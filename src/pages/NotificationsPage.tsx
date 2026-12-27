import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Check, CheckCheck, Search, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getNotifications, markNotificationsRead } from '../lib/api'
import { canViewNavItem, navByKey, navKeyForLink } from '../lib/navigation'
import type { NotificationRow } from '../lib/types'
import { cn, formatRelative, severityTone, titleCase } from '../lib/utils'
import { Badge, Button, PageHeader, Panel, RefreshButton } from '../components/ui/primitives'
import { Tabs, type TabItem } from '../components/ui/tabs'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

type Filter = 'all' | 'unread' | 'alert' | 'approval'

/** A search box earns its place only on a long list. */
const SEARCH_FROM = 9

const isAlert = (item: NotificationRow) => item.type === 'alert' || item.severity === 'critical' || item.severity === 'warning'

export function NotificationsPage() {
  const { projectId, projects, navigate, context } = useApp()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('all')

  const notificationsQuery = useQuery({ queryKey: ['notifications', projectId], queryFn: ({ signal }) => getNotifications(signal) })
  const notifications = useMemo(() => notificationsQuery.data?.notifications ?? [], [notificationsQuery.data])

  // `quiet` is for a notification marked as read because it was opened: no message is needed for that.
  const readMutation = useMutation({
    mutationFn: ({ id }: { id?: string; quiet?: boolean }) => markNotificationsRead(id),
    onSuccess: (response, { id, quiet }) => {
      queryClient.setQueryData(['notifications', projectId], response)
      void queryClient.invalidateQueries({ queryKey: ['notifications'] })
      if (!quiet) toast.success(id ? 'Marked as read' : 'All notifications marked as read')
    },
    onError: (error, { quiet }) => { if (!quiet) toast.error('Could not update notifications', (error as Error).message) },
  })

  const total = notifications.length
  const unread = notifications.filter((item) => !item.read).length
  const alerts = notifications.filter(isAlert).length
  const approvals = notifications.filter((item) => item.type === 'approval').length

  // A filter is offered only when it would narrow the list and still leave something in it.
  const narrows = (count: number) => count > 0 && count < total
  const tabs: TabItem[] = [
    { id: 'all', label: 'All' },
    ...(narrows(unread) ? [{ id: 'unread', label: 'Unread', count: unread }] : []),
    ...(narrows(alerts) ? [{ id: 'alert', label: 'Alerts', count: alerts }] : []),
    ...(narrows(approvals) ? [{ id: 'approval', label: 'Approvals', count: approvals }] : []),
  ]
  const filter: Filter = tabs.some((tab) => tab.id === chosen) ? chosen : 'all'
  const showSearch = total >= SEARCH_FROM
  // Notifications from several projects show only in the all-projects view.
  const listedProjects = projects.filter((project) => notifications.some((item) => item.projectId === project.id))
  const pickProject = projectId === 'all' && listedProjects.length > 1
  const project = pickProject ? projectFilter : 'all'

  const query = showSearch ? search.trim().toLowerCase() : ''
  const filtered = notifications.filter((item) => {
    if (filter === 'unread' && item.read) return false
    if (filter === 'alert' && !isAlert(item)) return false
    if (filter === 'approval' && item.type !== 'approval') return false
    if (project !== 'all' && item.projectId !== project) return false
    if (query && !`${item.title} ${item.body}`.toLowerCase().includes(query)) return false
    return true
  })
  const clearFilters = () => { setChosen('all'); setSearch(''); setProjectFilter('all') }

  /** The page a notification points to, when this person can open it. */
  const target = (item: NotificationRow) => {
    const key = navKeyForLink(item.link)
    return key && canViewNavItem(navByKey[key], context) ? key : null
  }
  const open = (item: NotificationRow, key: string) => {
    if (!item.read) readMutation.mutate({ id: item.id, quiet: true })
    navigate(key)
  }
  const markingAll = readMutation.isPending && !readMutation.variables?.id

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        actions={
          <>
            <RefreshButton onClick={() => { void notificationsQuery.refetch() }} busy={notificationsQuery.isFetching} />
            {unread > 0 && (
              <Button variant="primary" icon={<CheckCheck size={16} />} loading={markingAll} disabled={readMutation.isPending} onClick={() => readMutation.mutate({})}>Mark all read</Button>
            )}
          </>
        }
      />

      {(tabs.length > 1 || showSearch || pickProject) && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          {tabs.length > 1 && <Tabs tabs={tabs} value={filter} onValueChange={(id) => setChosen(id as Filter)} className="min-w-0 flex-1 basis-64" />}
          {showSearch && (
            <div className="relative w-full sm:w-72">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search notifications"
                aria-label="Search notifications"
                className="field h-10 min-h-0 py-0 pl-9 pr-10 text-ui"
              />
              {search && (
                <button type="button" onClick={() => setSearch('')} className="absolute right-0 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-ink-3 hover:text-ink" aria-label="Clear search"><X size={15} /></button>
              )}
            </div>
          )}
          {pickProject && (
            <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="field h-10 min-h-0 w-full text-ui font-semibold sm:w-56" aria-label="Filter by project">
              <option value="all">All projects</option>
              {listedProjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          )}
        </div>
      )}

      <Panel flush aria-label="Notifications">
        {notificationsQuery.isLoading ? (
          <div className="divide-y divide-line-soft" aria-busy="true">
            {[0, 1, 2].map((index) => (
              <div key={index} className="space-y-2 px-4 py-4 sm:px-5"><Skeleton className="h-4 w-52" /><Skeleton className="h-3 w-full max-w-lg" /></div>
            ))}
          </div>
        ) : notificationsQuery.isError ? (
          <div className="p-4"><ErrorState compact message={(notificationsQuery.error as Error).message} onRetry={() => { void notificationsQuery.refetch() }} /></div>
        ) : total === 0 ? (
          <EmptyState icon={<Bell size={22} strokeWidth={1.7} />} title="No notifications" description="Expiring permits, overdue items and approval requests show here." />
        ) : filtered.length === 0 ? (
          <EmptyState title="Nothing matches" action={<Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button>} />
        ) : (
          <ul className="divide-y divide-line-soft">
            {filtered.map((item) => {
              const key = target(item)
              return (
                <NotificationItem
                  key={item.id}
                  item={item}
                  marking={readMutation.isPending && readMutation.variables?.id === item.id && !readMutation.variables.quiet}
                  onRead={() => readMutation.mutate({ id: item.id })}
                  onOpen={key ? () => open(item, key) : undefined}
                  projectName={projectId === 'all' ? projects.find((entry) => entry.id === item.projectId)?.name : undefined}
                />
              )
            })}
          </ul>
        )}
      </Panel>
    </div>
  )
}

/** One notification. Pressing it opens the page it is about and marks it as read. */
function NotificationItem({ item, marking, onRead, onOpen, projectName }: { item: NotificationRow; marking: boolean; onRead: () => void; onOpen?: () => void; projectName?: string }) {
  const urgent = item.severity === 'critical' || item.severity === 'warning'
  const text = (
    <>
      <span className={cn('mt-[0.4rem] size-2 shrink-0 rounded-full', item.read ? 'bg-transparent' : 'bg-action')} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('text-ui leading-snug text-ink', item.read ? 'font-medium' : 'font-semibold')}>
            {!item.read && <span className="sr-only">Unread: </span>}{item.title}
          </span>
          {urgent && <Badge tone={severityTone(item.severity)}>{titleCase(item.severity)}</Badge>}
          {item.type === 'approval' && <Badge tone="info">Approval</Badge>}
        </span>
        {item.body && <span className="mt-0.5 block max-w-3xl text-label leading-relaxed text-ink-2">{item.body}</span>}
        <span className="mt-1 block text-meta text-ink-3">{formatRelative(item.createdAt)}{projectName ? `, ${projectName}` : ''}</span>
      </span>
    </>
  )
  const row = 'flex min-w-0 flex-1 items-start gap-3 py-3.5 pl-4 text-left sm:pl-5'
  return (
    <li className={cn('flex items-start gap-1 pr-2 transition-colors sm:pr-3', onOpen && 'hover:bg-surface-2')}>
      {onOpen
        ? <button type="button" onClick={onOpen} className={cn(row, 'focus-visible:-outline-offset-2')}>{text}</button>
        : <div className={row}>{text}</div>}
      {!item.read && (
        <Button variant="ghost" size="sm" className="mt-2 shrink-0" icon={<Check size={15} />} loading={marking} onClick={onRead} aria-label="Mark read">
          <span className="hidden sm:inline">Mark read</span>
        </Button>
      )}
    </li>
  )
}
