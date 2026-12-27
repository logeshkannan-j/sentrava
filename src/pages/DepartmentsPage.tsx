import { useQuery } from '@tanstack/react-query'
import { AlarmClock, CalendarClock, ChevronRight, Hourglass, Layers, ListTodo } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getDepartmentSummary } from '../lib/api'
import { canViewNavItem, navByKey, navKeyForRegisterType, titleLabel } from '../lib/navigation'
import type { AuditEvent, DepartmentRegisterSummary, DepartmentScopeSummary } from '../lib/types'
import { cn, formatRelative } from '../lib/utils'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { Badge, Button, PageHeader, Panel, RefreshButton } from '../components/ui/primitives'
import { Tabs } from '../components/ui/tabs'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { activityActor, activitySentence, isSiteActivity } from '../components/analytics/activity-format'

/** Rows of recent activity shown here; the audit log has the rest. */
const ACTIVITY_ROWS = 6

const plural = (count: number, word: string) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`
/** A list row that is one button: the focus ring stays inside the panel's edge. */
const rowButton = 'w-full text-left transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2'
/** The bars of one list share a scale. It starts at 10 so that one or two open records draw a short bar, not a full one. */
const barScale = (counts: number[]) => Math.max(10, ...counts)

interface OpenWork { open: number; overdue: number; dueSoon: number }

/** A register under the name the side menu gives its page, so one thing has one name. */
function registerName(register: DepartmentRegisterSummary, navKey: string | null): string {
  return (navKey && navByKey[navKey]?.label) || titleLabel(register.label)
}

/**
 * Open work as one thin bar: overdue, due in 7 days and the rest. Its length is the open count against the largest
 * in the list, so the rows can be compared at a glance.
 */
function OpenBar({ open, overdue, dueSoon, max }: OpenWork & { max: number }) {
  const parts = [
    { key: 'overdue', value: overdue, fill: 'bg-critical', label: 'overdue' },
    { key: 'due', value: dueSoon, fill: 'bg-warning', label: 'due in 7 days' },
    { key: 'other', value: Math.max(0, open - overdue - dueSoon), fill: 'bg-action', label: 'other open' },
  ].filter((part) => part.value > 0)
  return (
    <span className="flex h-2 gap-[2px]" style={{ width: `${Math.max(3, Math.min(100, (open / max) * 100))}%` }} role="img" aria-label={`${open} open: ${overdue} overdue, ${dueSoon} due in 7 days`}>
      {parts.map((part) => (
        <span key={part.key} title={`${part.value} ${part.label}`} className={cn('h-full min-w-1 basis-0 first:rounded-l-full last:rounded-r-full', part.fill)} style={{ flexGrow: part.value }} />
      ))}
    </span>
  )
}

function OpenBarKey() {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-ink-2" aria-label="Key">
      <li className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-critical" aria-hidden="true" />Overdue</li>
      <li className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-warning" aria-hidden="true" />Due in 7 days</li>
      <li className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-action" aria-hidden="true" />Other open</li>
    </ul>
  )
}

/** One department or one register: its name, and its open work only when there is some. */
function WorkRow({ name, detail, work, max, onOpen }: { name: string; detail?: string; work: OpenWork; max: number; onOpen?: () => void }) {
  const layout = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)_auto]'
  const content = (
    <>
      <span className="flex min-h-6 min-w-0 items-baseline gap-2">
        <span className="truncate text-ui font-semibold text-ink">{name}</span>
        {detail && <span className="shrink-0 text-meta text-ink-3">{detail}</span>}
      </span>
      {onOpen && <ChevronRight size={18} className="col-start-2 row-start-1 text-ink-3 md:col-start-3" aria-hidden="true" />}
      {work.open > 0 && (
        <span className="col-span-2 block min-w-0 md:col-span-1 md:col-start-2 md:row-start-1">
          <OpenBar {...work} max={max} />
          <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-ink-2">
            <span><span className="tabular font-semibold text-ink">{work.open.toLocaleString('en-IN')}</span> open</span>
            {work.overdue > 0 && <span className="font-semibold text-critical"><span className="tabular">{work.overdue.toLocaleString('en-IN')}</span> overdue</span>}
            {work.dueSoon > 0 && <span><span className="tabular font-semibold text-ink">{work.dueSoon.toLocaleString('en-IN')}</span> due in 7 days</span>}
          </span>
        </span>
      )}
    </>
  )
  return (
    <li>
      {onOpen
        ? <button type="button" onClick={onOpen} className={cn(rowButton, layout)}>{content}</button>
        : <div className={layout}>{content}</div>}
    </li>
  )
}

function RecentActivity({ events, currentActorId, onOpen, onOpenHistory, className }: {
  events: AuditEvent[]; currentActorId?: string; onOpen: (record: { id: string; type?: string; module?: string }) => void; onOpenHistory?: () => void; className?: string
}) {
  const row = 'block px-4 py-2.5 sm:px-5'
  return (
    <Panel
      title="Recent activity"
      flush
      className={className}
      action={onOpenHistory && events.length > ACTIVITY_ROWS ? <Button variant="ghost" size="xs" onClick={onOpenHistory}>Full history</Button> : undefined}
    >
      <ol className="divide-y divide-line-soft">
        {events.slice(0, ACTIVITY_ROWS).map((event) => {
          const text = (
            <>
              <span className="block break-words text-ui leading-snug text-ink">{activitySentence(event, activityActor(event, currentActorId))}</span>
              <span className="mt-0.5 block text-meta text-ink-3">{formatRelative(event.createdAt)}</span>
            </>
          )
          return (
            <li key={event.id}>
              {event.recordId
                ? <button type="button" onClick={() => onOpen({ id: event.recordId as string, type: event.recordType, module: event.module })} className={cn(rowButton, row)}>{text}</button>
                : <div className={row}>{text}</div>}
            </li>
          )
        })}
      </ol>
    </Panel>
  )
}

export function DepartmentsPage() {
  const { context, projectId, navigate, openRecord } = useApp()
  const [selected, setSelected] = useState('all')

  const summaryQuery = useQuery({
    queryKey: ['department-summary', projectId],
    queryFn: ({ signal }) => getDepartmentSummary(undefined, signal),
    staleTime: 15_000,
  })
  const summary = summaryQuery.data
  const scopes = useMemo(() => summary?.departments ?? [], [summary])
  // With one department there is nothing to compare, so it opens straight away.
  const activeScope = selected !== 'all' ? scopes.find((scope) => scope.id === selected) ?? null : scopes.length === 1 ? scopes[0] : null

  // Each register belongs to one department, so the totals for all departments are the sums.
  const totals = useMemo(() => activeScope?.totals ?? scopes.reduce(
    (sum, scope) => ({
      registers: sum.registers + scope.totals.registers, total: sum.total + scope.totals.total, open: sum.open + scope.totals.open,
      overdue: sum.overdue + scope.totals.overdue, dueSoon: sum.dueSoon + scope.totals.dueSoon, pending: sum.pending + scope.totals.pending,
    }),
    { registers: 0, total: 0, open: 0, overdue: 0, dueSoon: 0, pending: 0 },
  ), [activeScope, scopes])

  const figures: KpiItem[] = [
    { id: 'open', label: 'Open', value: totals.open, icon: ListTodo, tone: 'info' },
    { id: 'overdue', label: 'Overdue', value: totals.overdue, icon: AlarmClock, tone: totals.overdue ? 'critical' : 'neutral' },
    { id: 'due', label: 'Due in 7 days', value: totals.dueSoon, icon: CalendarClock, tone: totals.dueSoon ? 'warning' : 'neutral' },
    { id: 'pending', label: 'Pending action', value: totals.pending, icon: Hourglass, tone: totals.pending ? 'violet' : 'neutral' },
  ]

  const openDepartment = (id: string) => { setSelected(id); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const openHistory = canViewNavItem(navByKey['audit-logs'], context) ? () => navigate('audit-logs') : undefined
  const open = (record: { id: string; type?: string; module?: string }) => openRecord({ id: record.id, type: record.type, module: record.module })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Department dashboards"
        actions={<RefreshButton onClick={() => { void summaryQuery.refetch() }} busy={summaryQuery.isFetching} />}
      />

      {summaryQuery.isError && <ErrorState message={(summaryQuery.error as Error).message} onRetry={() => { void summaryQuery.refetch() }} />}

      {summaryQuery.isLoading && (
        <div className="surface divide-y divide-line-soft" aria-busy="true">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="flex items-center gap-4 px-5 py-4"><Skeleton className="h-4 w-40" /><Skeleton className="h-2 flex-1" /></div>
          ))}
        </div>
      )}

      {summary && scopes.length === 0 && (
        <Panel><EmptyState icon={<Layers size={22} strokeWidth={1.7} />} title="No department dashboards" description="Ask an administrator to give your role a department." /></Panel>
      )}

      {summary && scopes.length > 0 && (
        <>
          {scopes.length > 1 && (
            <Tabs
              value={activeScope ? activeScope.id : 'all'}
              onValueChange={setSelected}
              tabs={[
                { id: 'all', label: 'All' },
                ...scopes.map((scope) => ({ id: scope.id, label: scope.label, count: scope.totals.open > 0 ? scope.totals.open : undefined })),
              ]}
            />
          )}

          <KpiStrip items={figures} columns={4} hideWhenEmpty label={activeScope ? `Figures for ${activeScope.label}` : 'Figures for all departments'} />

          {activeScope
            ? <DepartmentDetail scope={activeScope} onOpenRegister={navigate} onOpenRecord={open} onOpenHistory={openHistory} currentActorId={context?.actorId} />
            : <AllDepartments scopes={scopes} onOpenDepartment={openDepartment} onOpenRegister={navigate} onOpenRecord={open} onOpenHistory={openHistory} currentActorId={context?.actorId} />}
        </>
      )}
    </div>
  )
}

/** Every department in one list, then the registers that need attention and what happened lately. */
function AllDepartments({ scopes, onOpenDepartment, onOpenRegister, onOpenRecord, onOpenHistory, currentActorId }: {
  scopes: DepartmentScopeSummary[]
  onOpenDepartment: (id: string) => void
  onOpenRegister: (key: string) => void
  onOpenRecord: (record: { id: string; type?: string; module?: string }) => void
  onOpenHistory?: () => void
  currentActorId?: string
}) {
  const attention = useMemo(() => scopes
    .flatMap((scope) => scope.registers.map((register) => ({ scope, register })))
    .filter(({ register }) => register.overdue > 0 || register.dueSoon > 0)
    .sort((a, b) => b.register.overdue - a.register.overdue || b.register.dueSoon - a.register.dueSoon)
    .slice(0, 9), [scopes])

  const activity = useMemo(() => {
    const seen = new Map<string, AuditEvent>()
    for (const scope of scopes) for (const event of scope.activity) if (!seen.has(event.id)) seen.set(event.id, event)
    return [...seen.values()].filter(isSiteActivity).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  }, [scopes])

  const max = barScale(scopes.map((scope) => scope.totals.open))
  const anyOpen = scopes.some((scope) => scope.totals.open > 0)

  return (
    <div className="space-y-5">
      <Panel title="Departments" flush action={anyOpen ? <OpenBarKey /> : undefined}>
        <ul className="divide-y divide-line-soft">
          {scopes.map((scope) => (
            <WorkRow key={scope.id} name={scope.label} detail={plural(scope.totals.registers, 'register')} work={scope.totals} max={max} onOpen={() => onOpenDepartment(scope.id)} />
          ))}
        </ul>
      </Panel>

      {(attention.length > 0 || activity.length > 0) && (
        <div className={cn('grid grid-cols-1 items-start gap-5', attention.length > 0 && activity.length > 0 && 'xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]')}>
          {attention.length > 0 && (
            <Panel title="Needs attention" flush>
              <ul className="divide-y divide-line-soft">
                {attention.map(({ scope, register }) => {
                  const navKey = navKeyForRegisterType(register.type)
                  const layout = 'flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 sm:px-5'
                  const content = (
                    <>
                      <span className="min-w-0 flex-1 basis-40">
                        <span className="block truncate text-ui font-semibold text-ink">{registerName(register, navKey)}</span>
                        <span className="block text-meta text-ink-3">{scope.label}</span>
                      </span>
                      <span className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {register.overdue > 0 && <Badge tone="critical">{register.overdue.toLocaleString('en-IN')} overdue</Badge>}
                        {register.dueSoon > 0 && <Badge tone="warning">{register.dueSoon.toLocaleString('en-IN')} due in 7 days</Badge>}
                      </span>
                    </>
                  )
                  return (
                    <li key={`${scope.id}:${register.type}`}>
                      {navKey
                        ? <button type="button" onClick={() => onOpenRegister(navKey)} className={cn(rowButton, layout)}>{content}</button>
                        : <div className={layout}>{content}</div>}
                    </li>
                  )
                })}
              </ul>
            </Panel>
          )}
          {activity.length > 0 && <RecentActivity events={activity} currentActorId={currentActorId} onOpen={onOpenRecord} onOpenHistory={onOpenHistory} />}
        </div>
      )}
    </div>
  )
}

/** One department: its registers with their open work, and what happened in it lately. */
function DepartmentDetail({ scope, onOpenRegister, onOpenRecord, onOpenHistory, currentActorId }: {
  scope: DepartmentScopeSummary
  onOpenRegister: (key: string) => void
  onOpenRecord: (record: { id: string; type?: string; module?: string }) => void
  onOpenHistory?: () => void
  currentActorId?: string
}) {
  const activity = scope.activity.filter(isSiteActivity)
  const max = barScale(scope.registers.map((register) => register.open))
  const anyOpen = scope.registers.some((register) => register.open > 0)
  return (
    <div className={cn('grid grid-cols-1 items-start gap-5', activity.length > 0 && 'xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]')}>
      <Panel title="Registers" flush={scope.registers.length > 0} action={anyOpen ? <OpenBarKey /> : undefined} aria-label={`Registers in ${scope.label}`}>
        {scope.registers.length === 0 ? (
          <EmptyState icon={<Layers size={22} strokeWidth={1.7} />} title="No registers in this department" className="py-8" />
        ) : (
          <ul className="divide-y divide-line-soft">
            {scope.registers.map((register) => {
              const navKey = navKeyForRegisterType(register.type)
              return (
                <WorkRow
                  key={register.type}
                  name={registerName(register, navKey)}
                  detail={register.total > 0 ? plural(register.total, 'record') : undefined}
                  work={register}
                  max={max}
                  onOpen={navKey ? () => onOpenRegister(navKey) : undefined}
                />
              )
            })}
          </ul>
        )}
      </Panel>
      {activity.length > 0 && <RecentActivity events={activity} currentActorId={currentActorId} onOpen={onOpenRecord} onOpenHistory={onOpenHistory} />}
    </div>
  )
}
