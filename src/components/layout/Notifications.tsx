import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCheck } from 'lucide-react'
import { useApp } from '../../lib/app-context'
import { getNotifications, markNotificationsRead } from '../../lib/api'
import { canViewNavItem, navByKey, navKeyForLink } from '../../lib/navigation'
import type { NotificationRow } from '../../lib/types'
import { cn, formatRelative, severityTone } from '../../lib/utils'
import { Badge, Button, SignMark } from '../ui/primitives'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import { EmptyState, ErrorState, Skeleton } from '../ui/states'
import { SegmentedControl } from '../ui/tabs'
import { useToast } from '../ui/toast'

/** The project's notifications, shared by the bell (its count) and the sheet (its list). */
function useNotifications() {
  const { projectId } = useApp()
  return useQuery({ queryKey: ['notifications', projectId], queryFn: ({ signal }) => getNotifications(signal), retry: 1 })
}

/** How many notifications are new: the number on the bell. */
export function useUnreadNotifications(): number {
  const query = useNotifications()
  return useMemo(() => (query.data?.notifications ?? []).filter((item) => !item.read).length, [query.data])
}

/** The small red count on a bell. Hidden from screen readers: the button's own name says the number. */
export function UnreadCount({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null
  return (
    <span className={cn('tabular grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full bg-critical px-1 text-micro font-bold leading-none text-on-critical', className)} aria-hidden="true">
      {count > 9 ? '9+' : count}
    </span>
  )
}

function NotificationItem({ item, onOpen }: { item: NotificationRow; onOpen: (item: NotificationRow) => void }) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(item)} className="flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors hover:bg-surface-2">
        <SignMark tone={severityTone(item.severity)} size={12} className="mt-[0.3rem]" />
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className={cn('text-ui leading-snug text-ink', item.read ? 'font-medium' : 'font-bold')}>{item.title}</span>
            {!item.read && <Badge tone="info" className="shrink-0">New</Badge>}
          </span>
          <span className="mt-0.5 block text-label leading-relaxed text-ink-2">{item.body}</span>
          <span className="mt-1 block text-meta text-ink-3">{formatRelative(item.createdAt)}</span>
        </span>
      </button>
    </li>
  )
}

/** Alerts and approvals in a sheet at the side: all or only the new ones, and one button to mark them read. */
export function NotificationsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { projectId, context, navigate, warmPage } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const query = useNotifications()
  const notifications = query.data?.notifications ?? []
  const unread = notifications.filter((item) => !item.read).length
  const shown = filter === 'unread' ? notifications.filter((item) => !item.read) : notifications

  const markAll = async () => {
    try {
      await markNotificationsRead()
      await queryClient.invalidateQueries({ queryKey: ['notifications', projectId] })
      toast.success('All notifications marked as read')
    } catch (error) { toast.error('Notifications were not updated', `${(error as Error).message} Try again.`) }
  }

  const openNotification = (item: NotificationRow) => {
    if (!item.read) {
      markNotificationsRead(item.id).then(() => queryClient.invalidateQueries({ queryKey: ['notifications', projectId] })).catch(() => undefined)
    }
    const target = navKeyForLink(item.link)
    onOpenChange(false)
    if (target && canViewNavItem(navByKey[target], context)) navigate(target)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent variant="sheet" className="flex max-w-[30rem] flex-col p-0" aria-describedby={undefined}>
        <DialogHeader className="shrink-0">
          <DialogTitle>Notifications</DialogTitle>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl size="md" value={filter} onChange={setFilter} options={[{ value: 'all', label: `All (${notifications.length})` }, { value: 'unread', label: `New (${unread})` }]} />
            <Button variant="ghost" size="sm" icon={<CheckCheck size={16} aria-hidden="true" />} onClick={markAll} disabled={!unread}>Mark all as read</Button>
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {query.isLoading && (
            <div className="divide-y divide-line-soft">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="flex gap-3 px-5 py-4"><Skeleton className="size-4" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3 w-1/3" /></div></div>
              ))}
            </div>
          )}
          {query.isError && <div className="p-4"><ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} compact /></div>}
          {!query.isLoading && !query.isError && shown.length === 0 && (
            <EmptyState
              icon={<Bell size={22} strokeWidth={1.7} />}
              title={filter === 'unread' ? 'Nothing new' : 'No notifications yet'}
              description={filter === 'unread' ? undefined : 'Approvals waiting for you and safety alerts will show here.'}
            />
          )}
          {shown.length > 0 && (
            <ul className="divide-y divide-line-soft">
              {shown.map((item) => <NotificationItem key={item.id} item={item} onOpen={openNotification} />)}
            </ul>
          )}
        </div>
        <div className="shrink-0 border-t border-line-soft px-5 py-3.5">
          <Button variant="secondary" className="w-full" onPointerEnter={() => warmPage('notifications')} onClick={() => { onOpenChange(false); navigate('notifications') }}>See all notifications</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
