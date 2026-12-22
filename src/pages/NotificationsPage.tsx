import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowRight, Bell, BellRing, Check, CheckCheck, CheckCircle2, ClipboardCheck, Info, RefreshCw, Search, ShieldAlert, X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getNotifications, markNotificationsRead } from '../lib/api'
import { navItems } from '../lib/navigation'
import type { NotificationRow } from '../lib/types'
import { cn, formatRelative, severityTone } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

type Filter = 'all' | 'unread' | 'alert' | 'approval'

function iconFor(severity: string) {
  switch (severity) {
    case 'critical': return ShieldAlert
    case 'warning': return AlertTriangle
    case 'success': return CheckCircle2
    case 'info': return Info
    default: return BellRing
  }
}

function navForLink(link: string): string | null {
  const match = navItems.find((item) => item.label === link || item.module === link || (item.module ?? '').toLowerCase() === link.toLowerCase())
  return match?.key ?? null
}

export function NotificationsPage() {
  const { projectId, projects, navigate } = useApp()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('all')

  const notificationsQuery = useQuery({ queryKey: ['notifications', projectId], queryFn: ({ signal }) => getNotifications(signal) })
  const notifications = useMemo(() => notificationsQuery.data?.notifications ?? [], [notificationsQuery.data])

  const readMutation = useMutation({
    mutationFn: (id?: string) => markNotificationsRead(id),
    onSuccess: (response, id) => {
      queryClient.setQueryData(['notifications', projectId], response)
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      if (id) toast.success('Notification marked as read')
      else toast.success('All notifications marked as read', 'The notification centre and top bar are now up to date.')
    },
    onError: (error) => toast.error('Could not update notifications', (error as Error).message),
  })

  const unread = notifications.filter((item) => !item.read).length
  const alertCount = notifications.filter((item) => item.type === 'alert' || item.severity === 'critical' || item.severity === 'warning').length
  const approvalCount = notifications.filter((item) => item.type === 'approval').length

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return notifications.filter((item) => {
      if (filter === 'unread' && item.read) return false
      if (filter === 'alert' && !(item.type === 'alert' || item.severity === 'critical' || item.severity === 'warning')) return false
      if (filter === 'approval' && item.type !== 'approval') return false
      if (projectFilter !== 'all' && item.projectId !== projectFilter) return false
      if (query && !`${item.title} ${item.body}`.toLowerCase().includes(query)) return false
      return true
    })
  }, [notifications, filter, search, projectFilter])

  const filters: Array<{ id: Filter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: notifications.length },
    { id: 'unread', label: 'Unread', count: unread },
    { id: 'alert', label: 'Alerts', count: alertCount },
    { id: 'approval', label: 'Approvals', count: approvalCount },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Communication · Notifications"
        title="Notification Centre"
        description="Alerts and approval requests from this project's records and the gate."
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={notificationsQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void notificationsQuery.refetch() }} disabled={notificationsQuery.isFetching}>Refresh</Button>
            <Button variant="primary" size="sm" icon={<CheckCheck size={14} />} loading={readMutation.isPending && readMutation.variables === undefined} disabled={unread === 0 || readMutation.isPending} onClick={() => readMutation.mutate(undefined)}>Mark all as read</Button>
          </>
        }
      />

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { label: 'Unread', value: unread, hint: `${notifications.length} in total`, icon: Bell, tone: unread > 0 ? 'border-gold-bright/25 bg-gold-soft text-gold' : 'border-line bg-surface-2 text-ink-2' },
          { label: 'Alerts & warnings', value: alertCount, hint: 'Need attention soon', icon: AlertTriangle, tone: alertCount > 0 ? 'border-warning/25 bg-warning-soft text-warning' : 'border-line bg-surface-2 text-ink-2' },
          { label: 'Approvals waiting', value: approvalCount, hint: 'Waiting for someone to approve', icon: ClipboardCheck, tone: approvalCount > 0 ? 'border-info/25 bg-info-soft text-info' : 'border-line bg-surface-2 text-ink-2' },
        ].map((item) => {
          const Icon = item.icon
          return (
            <div key={item.label} className="surface flex items-center gap-3 p-4">
              <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl border', item.tone)}><Icon size={17} /></span>
              <div className="min-w-0">
                <div className="text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">{item.label}</div>
                <div className="font-display text-[22px] font-semibold leading-tight text-ink">{item.value}</div>
                <div className="truncate text-[10.5px] text-ink-2">{item.hint}</div>
              </div>
            </div>
          )
        })}
      </section>

      <section className="surface overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line-soft p-3.5 sm:p-4">
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
            {filters.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                aria-pressed={filter === item.id}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors',
                  filter === item.id ? 'bg-gold-soft text-gold ring-1 ring-gold-bright/30' : 'text-ink-2 hover:bg-surface-3 hover:text-ink',
                )}
              >
                {item.label}
                <span className={cn('rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold', filter === item.id ? 'bg-gold-bright/20' : 'bg-surface-3 text-ink-3')}>{item.count}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search notifications by title or message…"
                aria-label="Search notifications"
                className="field h-9 pl-9 pr-8 text-[12.5px]"
              />
              {search && (
                <button type="button" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search"><X size={12} /></button>
              )}
            </div>
            {projects.length > 1 && (
              <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="field h-9 w-full text-[12px] sm:w-56" aria-label="Filter by project">
                <option value="all">All projects</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
            )}
          </div>
        </div>

        {notificationsQuery.isLoading ? (
          <div className="divide-y divide-line-soft">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="flex items-start gap-3 px-4 py-4">
                <Skeleton className="size-10 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-52" />
                  <Skeleton className="h-3 w-full max-w-lg" />
                  <Skeleton className="h-2.5 w-32" />
                </div>
              </div>
            ))}
          </div>
        ) : notificationsQuery.isError ? (
          <div className="p-4"><ErrorState compact message={(notificationsQuery.error as Error).message} onRetry={() => { void notificationsQuery.refetch() }} /></div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={notifications.length === 0 || filter === 'unread' ? <CheckCheck size={21} /> : <Bell size={21} />}
            title={notifications.length === 0 ? 'You are all caught up' : filter === 'unread' ? 'Nothing unread' : 'No notifications match these filters'}
            description={notifications.length === 0 ? 'Nothing needs your attention right now. Expiring permits, overdue items and approval requests will show up here.' : filter === 'unread' ? 'You have read every notification.' : 'Try a different filter or clear the search.'}
            action={notifications.length > 0 && (search || filter !== 'all' || projectFilter !== 'all')
              ? <Button variant="secondary" size="sm" onClick={() => { setFilter('all'); setSearch(''); setProjectFilter('all') }}>Clear filters</Button>
              : notifications.length === 0 ? <Button variant="secondary" size="sm" icon={<ArrowRight size={12} />} onClick={() => navigate('dashboard')}>Back to dashboard</Button> : undefined}
            className="py-14"
          />
        ) : (
          <ul className="divide-y divide-line-soft">
            {filtered.map((item) => <NotificationItem key={item.id} item={item} marking={readMutation.isPending && readMutation.variables === item.id} onRead={() => readMutation.mutate(item.id)} onOpen={navForLink(item.link) ? () => navigate(navForLink(item.link) as string) : undefined} projectName={projects.find((project) => project.id === item.projectId)?.name} />)}
          </ul>
        )}
      </section>

      <p className="px-1 text-[10.5px] leading-relaxed text-ink-3">
        Notifications come from this project's live records. Marking one as read also clears it from the bell in the top bar.
      </p>
    </div>
  )
}

function NotificationItem({ item, marking, onRead, onOpen, projectName }: { item: NotificationRow; marking: boolean; onRead: () => void; onOpen?: () => void; projectName?: string }) {
  const Icon = iconFor(item.severity)
  const tone = severityTone(item.severity)
  const iconTone = {
    critical: 'border-critical/25 bg-critical-soft text-critical',
    warning: 'border-warning/25 bg-warning-soft text-warning',
    success: 'border-success/25 bg-success-soft text-success',
    info: 'border-info/25 bg-info-soft text-info',
    neutral: 'border-line bg-surface-2 text-ink-2',
    gold: 'border-gold-bright/25 bg-gold-soft text-gold',
    violet: 'border-violet/25 bg-violet-soft text-violet',
  }[tone]
  return (
    <li className={cn('flex flex-col gap-3 px-4 py-4 transition-colors sm:flex-row sm:items-start', !item.read && 'bg-gold-soft/20')}>
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl border', iconTone)}><Icon size={17} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {!item.read && <span className="size-2 rounded-full bg-gold-bright" aria-label="Unread" />}
          <h3 className={cn('text-[13px] leading-snug text-ink', item.read ? 'font-semibold' : 'font-bold')}>{item.title}</h3>
          <Badge tone={tone}>{item.severity}</Badge>
          {item.type === 'approval' && <Badge tone="info">Approval</Badge>}
          {!item.read && <Badge tone="gold">Unread</Badge>}
        </div>
        <p className="mt-1 max-w-3xl text-[12px] leading-relaxed text-ink-2">{item.body}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-ink-3">
          <span className="font-mono">{formatRelative(item.createdAt)}</span>
          <span aria-hidden="true">·</span>
          <span>{item.link}</span>
          {projectName && (<><span aria-hidden="true">·</span><span>{projectName}</span></>)}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
        {onOpen && (
          <Button variant="secondary" size="sm" icon={<ArrowRight size={12} />} onClick={onOpen}>Open {item.link}</Button>
        )}
        {!item.read && (
          <Button variant="ghost" size="sm" icon={<Check size={13} />} loading={marking} onClick={onRead}>Mark read</Button>
        )}
      </div>
    </li>
  )
}
