import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CheckCircle2 } from 'lucide-react'
import { useTheme } from '../../lib/theme'
import type { DashboardData, ProjectSummary } from '../../lib/types'
import { statusTone } from '../../lib/utils'
import { ChartEmpty, chartAxisStroke, chartAxisTick, chartGridStroke, chartTooltipItemStyle, chartTooltipLabelStyle, chartTooltipStyle } from '../ui/chart-kit'
import { Badge, ProgressBar } from '../ui/primitives'

const tooltipProps = {
  contentStyle: chartTooltipStyle,
  labelStyle: chartTooltipLabelStyle,
  itemStyle: chartTooltipItemStyle,
  cursor: { fill: 'var(--surface-2)', opacity: 0.7 },
}

export function SafetyTrendChart({ data, height = 260 }: { data: DashboardData['safetyTrend']; height?: number }) {
  if (!data.length) return <ChartEmpty height={height} />
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 14, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="safetyFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-gold)" stopOpacity={0.32} />
              <stop offset="100%" stopColor="var(--chart-gold)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={chartGridStroke} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} />
          <YAxis domain={[70, 100]} ticks={[70, 80, 90, 100]} tick={chartAxisTick} tickLine={false} axisLine={false} width={48} tickFormatter={(value) => `${value}%`} />
          <Tooltip {...tooltipProps} formatter={(value, name) => [name === 'score' ? `${value}%` : String(value), name === 'score' ? 'Compliance score' : name === 'lostTime' ? 'Lost-time incidents' : String(name)]} />
          <ReferenceLine y={95} stroke="var(--chart-green)" strokeDasharray="5 5" strokeOpacity={0.7} label={{ value: 'Target 95%', position: 'insideTopRight', fill: 'var(--chart-green)', fontSize: 10, fontWeight: 700 }} />
          <Area type="monotone" dataKey="score" stroke="var(--chart-gold)" strokeWidth={2.4} fill="url(#safetyFill)" dot={{ r: 3, fill: 'var(--surface)', stroke: 'var(--chart-gold)', strokeWidth: 2 }} activeDot={{ r: 5 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ManpowerChart({ data, height = 230 }: { data: DashboardData['manpower']; height?: number }) {
  if (!data.length) return <ChartEmpty height={height} />
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
          <defs>
            <linearGradient id="manpowerFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-blue)" stopOpacity={0.95} />
              <stop offset="100%" stopColor="var(--chart-blue)" stopOpacity={0.45} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={chartGridStroke} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" tick={chartAxisTick} tickLine={false} axisLine={{ stroke: chartAxisStroke }} dy={6} />
          <YAxis tick={chartAxisTick} tickLine={false} axisLine={false} width={34} allowDecimals={false} />
          <Tooltip {...tooltipProps} formatter={(value) => [String(value), 'Workers on site']} />
          <Bar dataKey="count" fill="url(#manpowerFill)" radius={[6, 6, 2, 2]} maxBarSize={44}>
            {data.map((entry, index) => <Cell key={entry.name} fill={index === data.length - 1 ? 'var(--chart-gold)' : 'url(#manpowerFill)'} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export function RiskDonut({ data, height = 220 }: { data: DashboardData['riskDistribution']; height?: number }) {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const total = data.reduce((sum, item) => sum + item.value, 0)
  if (!total) return <ChartEmpty height={height} message="No open risk-classified records" />
  const colors: Record<string, string> = {
    Critical: dark ? '#E66363' : '#C74343', High: dark ? '#F5B69E' : '#C97A55', Medium: dark ? '#8DB9F0' : '#2F659D', Low: dark ? '#22AD82' : '#14906B',
  }
  return (
    <div className="flex flex-col items-center gap-3 sm:flex-row">
      <div className="relative shrink-0" style={{ width: 176, height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip {...tooltipProps} formatter={(value, name) => [String(value), String(name)]} />
            <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={78} paddingAngle={3} stroke="none">
              {data.map((entry) => <Cell key={entry.name} fill={colors[entry.name] ?? 'var(--chart-slate)'} />)}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="text-center"><div className="font-display text-[24px] font-semibold leading-none text-ink">{total}</div><div className="mt-1 text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Records</div></div>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2 self-center">
        {data.map((item) => (
          <div key={item.name} className="flex items-center gap-2.5">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: colors[item.name] ?? 'var(--chart-slate)' }} />
            <span className="flex-1 text-[11.5px] font-semibold text-ink-2">{item.name}</span>
            <span className="font-mono text-[11.5px] font-bold text-ink">{item.value}</span>
            <span className="w-10 text-right font-mono text-[10px] text-ink-3">{Math.round((item.value / total) * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function PermitActivityChart({ data, height = 230 }: { data: DashboardData['permitActivity']; height?: number }) {
  if (!data.length) return <ChartEmpty height={height} message="No permits in this project scope" />
  const colors: Record<string, string> = {
    Active: 'var(--chart-green)', Approved: 'var(--chart-blue)', 'Pending approval': 'var(--chart-gold)', Draft: 'var(--chart-slate)', Expiring: 'var(--chart-orange)', Closed: 'var(--chart-slate)',
  }
  const chartHeight = Math.max(height, data.length * 38 + 36)
  return (
    <div style={{ height: chartHeight }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 28, left: 8, bottom: 0 }} barCategoryGap="30%">
          <CartesianGrid stroke={chartGridStroke} strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tick={chartAxisTick} tickLine={false} axisLine={false} allowDecimals={false} />
          <YAxis type="category" dataKey="name" tick={{ ...chartAxisTick, fontSize: 11, fontWeight: 600 }} tickLine={false} axisLine={{ stroke: chartAxisStroke }} width={104} />
          <Tooltip {...tooltipProps} formatter={(value) => [String(value), 'Permits']} />
          <Bar dataKey="count" radius={[0, 6, 6, 0]} barSize={16} label={{ position: 'right', fill: 'var(--text-2)', fontSize: 10.5, fontWeight: 700 }}>
            {data.map((entry) => <Cell key={entry.name} fill={colors[entry.name] ?? 'var(--chart-slate)'} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ContractorPerformanceList({ data }: { data: DashboardData['contractorPerformance'] }) {
  if (!data.length) return <ChartEmpty height={220} message="No contractors registered" />
  return (
    <div className="space-y-3.5 px-2 pb-1 pt-1">
      {data.map((contractor) => (
        <div key={contractor.name}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-bold text-ink">{contractor.name}</div>
              <div className="mt-0.5 text-[10.5px] text-ink-3">{contractor.workers} workers · {contractor.status}</div>
            </div>
            <Badge tone={contractor.compliance >= 90 ? 'success' : contractor.compliance >= 75 ? 'warning' : 'critical'}>{contractor.compliance}%</Badge>
          </div>
          <ProgressBar value={contractor.compliance} tone={contractor.compliance >= 90 ? 'success' : contractor.compliance >= 75 ? 'warning' : 'critical'} className="mt-2" />
        </div>
      ))}
    </div>
  )
}

export function CorrectiveActionsDonut({ data, height = 220 }: { data: DashboardData['correctiveActions']; height?: number }) {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const total = data.reduce((sum, item) => sum + item.value, 0)
  if (!total) return <ChartEmpty height={height} message="No NCR / corrective actions recorded" />
  const colors: Record<string, string> = { Closed: dark ? '#22AD82' : '#14906B', 'In progress': dark ? '#F5B69E' : '#C97A55', Open: dark ? '#E66363' : '#C74343' }
  return (
    <div className="flex flex-col items-center gap-3 sm:flex-row">
      <div className="relative shrink-0" style={{ width: 176, height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip {...tooltipProps} formatter={(value, name) => [String(value), String(name)]} />
            <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={78} paddingAngle={3} stroke="none">
              {data.map((entry) => <Cell key={entry.name} fill={colors[entry.name] ?? 'var(--chart-slate)'} />)}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="text-center"><div className="font-display text-[24px] font-semibold leading-none text-ink">{total}</div><div className="mt-1 text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-3">NCRs</div></div>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2 self-center">
        {data.map((item) => (
          <div key={item.name} className="flex items-center gap-2.5">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: colors[item.name] ?? 'var(--chart-slate)' }} />
            <span className="flex-1 text-[11.5px] font-semibold text-ink-2">{item.name}</span>
            <span className="font-mono text-[11.5px] font-bold text-ink">{item.value}</span>
            <span className="w-10 text-right font-mono text-[10px] text-ink-3">{Math.round((item.value / total) * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function IncidentCompositionChart({ stats, height = 220 }: { stats: DashboardData['stats']; height?: number }) {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const other = Math.max(0, stats.incidents - stats.nearMiss - stats.lostTime)
  const data = [
    { name: 'Near miss', value: stats.nearMiss, color: dark ? '#4F97E6' : '#2F75C4' },
    { name: 'Lost time', value: stats.lostTime, color: dark ? '#E66363' : '#C74343' },
    { name: 'Other incidents', value: other, color: dark ? '#64748B' : '#7B8798' },
  ].filter((item) => item.value > 0)
  if (!data.length) return <ChartEmpty height={height} message="No incidents recorded for this project yet" />
  const total = data.reduce((sum, item) => sum + item.value, 0)
  return (
    <div className="flex flex-col items-center gap-3 sm:flex-row">
      <div className="relative shrink-0" style={{ width: 176, height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip {...tooltipProps} formatter={(value, name) => [String(value), String(name)]} />
            <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={78} paddingAngle={3} stroke="none">
              {data.map((entry) => <Cell key={entry.name} fill={entry.color} />)}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="text-center"><div className="font-display text-[24px] font-semibold leading-none text-ink">{total}</div><div className="mt-1 text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Incidents</div></div>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-2 self-center">
        {data.map((item) => (
          <div key={item.name} className="flex items-center gap-2.5">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: item.color }} />
            <span className="flex-1 text-[11.5px] font-semibold text-ink-2">{item.name}</span>
            <span className="font-mono text-[11.5px] font-bold text-ink">{item.value}</span>
          </div>
        ))}
        {stats.daysSinceLti != null && <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-success/20 bg-success-soft px-2.5 py-1.5 text-[10.5px] font-bold text-success"><CheckCircle2 size={12} />{stats.daysSinceLti} days without lost-time injury</div>}
      </div>
    </div>
  )
}

export function ProjectProgressChart({ projects, height = 220 }: { projects: ProjectSummary[]; height?: number }) {
  if (!projects.length) return <ChartEmpty height={height} message="No projects in this scope" />
  return (
    <div className="flex flex-col justify-center gap-4 px-2 py-2" style={{ minHeight: height }}>
      {projects.map((project) => (
        <div key={project.id}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-bold text-ink">{project.name}</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-ink-3">
                <span className="font-mono">{project.code}</span><span>·</span><span className="truncate">{project.location || 'Location not set'}</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge tone={statusTone(project.status)}>{project.status}</Badge>
              <span className="font-display text-[15px] font-semibold text-ink">{typeof project.progress === 'number' ? `${project.progress}%` : '—'}</span>
            </div>
          </div>
          <ProgressBar value={project.progress ?? 0} tone="gold" className="mt-2" />
        </div>
      ))}
    </div>
  )
}
