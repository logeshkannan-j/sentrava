import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell, Building2, CalendarDays, Check, CheckCheck, ChevronDown, CircleAlert, FolderKanban, HelpCircle, Info, Menu, Moon, Plus, Search, Sun, TriangleAlert, UserPlus, ScanLine, ArrowRight,
} from 'lucide-react'
import { useApp, periodLabels } from '../../lib/app-context'
import { useTheme } from '../../lib/theme'
import { getNotifications, getSettings, markNotificationsRead } from '../../lib/api'
import { canCreateType, canViewNavItem, navByKey, navItems, quickCreateNavItems } from '../../lib/navigation'
import type { NotificationRow, PeriodKey } from '../../lib/types'
import { cn, formatRelative, severityTone, statusTone } from '../../lib/utils'
import { Button, IconButton, Kbd } from '../ui/primitives'
import { Badge } from '../ui/primitives'
import { Tooltip } from '../ui/controls'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/menu'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { EmptyState, ErrorState, Skeleton } from '../ui/states'
import { useToast } from '../ui/toast'
import { ShieldMark } from '../brand/Logo'
import { Biggie3D } from '../ai/Biggie3D'

const periods: PeriodKey[] = ['today', 'week', 'month', 'quarter']

const severityIcon: Record<string, typeof Info> = { critical: CircleAlert, warning: TriangleAlert, success: Check, info: Info }

function NotificationItem({ item, onOpen }: { item: NotificationRow; onOpen: (item: NotificationRow) => void }) {
  const tone = severityTone(item.severity)
  const Icon = severityIcon[item.severity] ?? Info
  const toneClass = { critical: 'bg-critical-soft text-critical border-critical/25', warning: 'bg-warning-soft text-warning border-warning/25', success: 'bg-success-soft text-success border-success/25', info: 'bg-info-soft text-info border-info/25', neutral: 'bg-surface-3 text-ink-2 border-line', gold: 'bg-gold-soft text-gold border-gold/25', violet: 'bg-violet-soft text-violet border-violet/25' }[tone]
  return (
    <button type="button" onClick={() => onOpen(item)} className={cn('group flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors', item.read ? 'border-line-soft bg-transparent hover:bg-surface-2' : 'border-line bg-surface-2/70 hover:border-gold-bright/35')}>
      <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border', toneClass)}><Icon size={15} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-2">
          <span className={cn('text-[12.5px] leading-snug text-ink', item.read ? 'font-semibold' : 'font-bold')}>{item.title}</span>
          {!item.read && <span className="mt-1 size-1.5 shrink-0 rounded-full bg-gold-bright" aria-label="Unread" />}
        </span>
        <span className="mt-0.5 block text-[11.5px] leading-relaxed text-ink-2">{item.body}</span>
        <span className="mt-1.5 flex items-center gap-2 text-[10px] font-medium text-ink-3">
          {formatRelative(item.createdAt)}<span className="size-0.5 rounded-full bg-ink-3" />{item.link || 'Workspace'}<ArrowRight size={11} className="opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
        </span>
      </span>
    </button>
  )
}

export function Topbar({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const { projectId, setProjectId, context, projects, period, setPeriod, openCommandPalette, openQuickCreate, navigate, openAI } = useApp()
  const { resolvedTheme, setTheme } = useTheme()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all')

  const activeProject = useMemo(() => projects.find((project) => project.id === projectId), [projects, projectId])
  const quickCreateItems = useMemo(() => quickCreateNavItems(context), [context])
  const canRegisterWorker = canViewNavItem(navByKey['worker-registration'], context) && canCreateType('worker', context)
  const canLaunchGate = Boolean(context?.canUseGate)
  const hasQuickActions = quickCreateItems.length > 0 || canRegisterWorker || canLaunchGate
  const notificationsQuery = useQuery({ queryKey: ['notifications', projectId], queryFn: ({ signal }) => getNotifications(signal), retry: 1 })
  const notifications = notificationsQuery.data?.notifications ?? []
  const unread = notifications.filter((item) => !item.read).length
  const visibleNotifications = notifFilter === 'unread' ? notifications.filter((item) => !item.read) : notifications
  const settingsQuery = useQuery({ queryKey: ['settings', projectId], queryFn: ({ signal }) => getSettings(signal), staleTime: 300_000, retry: 1 })
  const orgName = settingsQuery.data?.settings.orgName?.trim() || 'SENTRAVA Infra Projects'
  // One project means one site to control: no portfolio scope to switch to.
  const singleProject = projects.length === 1

  const switchProject = (id: string) => {
    if (id === projectId) return
    setProjectId(id)
    const next = projects.find((project) => project.id === id)
    toast.toast({ title: id === 'all' ? 'Scope: all authorized projects' : `Switched to ${next?.name ?? id}`, description: id === 'all' ? 'Portfolio view is read-only. Select a project to create or change records.' : 'Dashboard, workspaces and searches are now project-scoped.', variant: 'info', duration: 3200 })
  }

  const markAll = async () => {
    try {
      await markNotificationsRead()
      await queryClient.invalidateQueries({ queryKey: ['notifications', projectId] })
      toast.success('All notifications marked as read')
    } catch (error) { toast.error('Could not update notifications', (error as Error).message) }
  }

  const openNotification = async (item: NotificationRow) => {
    if (!item.read) {
      markNotificationsRead(item.id).then(() => queryClient.invalidateQueries({ queryKey: ['notifications', projectId] })).catch(() => undefined)
    }
    const target = navItems.find((nav) => nav.label === item.link)
    setNotificationsOpen(false)
    if (target && canViewNavItem(target, context)) navigate(target.key)
  }

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line bg-[var(--topbar)] px-3 backdrop-blur-xl sm:gap-3 sm:px-5 lg:px-6">
        <IconButton label="Open navigation" onClick={onOpenSidebar} className="lg:hidden"><Menu size={19} /></IconButton>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="group flex min-w-0 items-center gap-2.5 rounded-xl border border-transparent px-1.5 py-1.5 text-left transition-colors hover:border-line hover:bg-surface-2 sm:px-2.5" aria-label="Switch organization or project">
              <span className="relative grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2">
                <Building2 size={15} className="text-gold" />
                <span className="absolute -bottom-1 -right-1 grid size-3.5 place-items-center rounded-full border border-surface bg-gold-bright text-[#13213A]"><ShieldMark size={8} tone="mono" /></span>
              </span>
              <span className="hidden min-w-0 flex-col sm:flex">
                <span className="max-w-[160px] truncate text-[9.5px] font-bold uppercase tracking-[0.12em] text-ink-3">{orgName}</span>
                <span className="flex items-center gap-1.5 text-[12.5px] font-bold leading-tight text-ink">
                  <span className="max-w-[180px] truncate">{projectId === 'all' ? 'All authorized projects' : activeProject?.name ?? 'Select project'}</span>
                  <ChevronDown size={13} className="text-ink-3 transition-transform group-data-[state=open]:rotate-180" />
                </span>
              </span>
              <span className="flex min-w-0 flex-col sm:hidden">
                <span className="max-w-[130px] truncate text-[12px] font-bold leading-tight text-ink">{projectId === 'all' ? 'All projects' : activeProject?.name ?? 'Workspace'}</span>
                <span className="text-[9.5px] font-semibold text-ink-3">{projectId === 'all' ? 'Read-only scope' : 'Active project'}</span>
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[310px] p-2">
            <div className="flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 px-3 py-2.5">
              <span className="grid size-9 place-items-center rounded-lg bg-gold-soft text-gold"><ShieldMark size={20} /></span>
              <div className="min-w-0">
                <div className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-ink-3">Organization</div>
                <div className="truncate text-[13px] font-bold text-ink">{orgName}</div>
                <div className="text-[10px] text-ink-3">Enterprise · India · Asia/Kolkata</div>
              </div>
            </div>
            <DropdownMenuLabel className="flex items-center justify-between"><span className="flex items-center gap-1.5"><FolderKanban size={11} />Project context</span><span className="font-mono text-[9px] normal-case tracking-normal text-ink-3">{projects.length} authorised</span></DropdownMenuLabel>
            <div className="muted-scroll max-h-[290px] overflow-y-auto">
              {projects.map((project) => {
                const active = project.id === projectId
                return (
                  <DropdownMenuItem key={project.id} onSelect={() => switchProject(project.id)} className={cn('items-start py-2', active && 'bg-gold-soft')}>
                    <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border', active ? 'border-gold-bright bg-gold-bright text-[#13213A]' : 'border-line')}>{active && <Check size={10} strokeWidth={3} />}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2"><span className="truncate font-bold text-ink">{project.name}</span><Badge tone={statusTone(project.status)} className="!px-1.5 !text-[9px]">{project.status}</Badge></span>
                      <span className="mt-0.5 block truncate font-mono text-[10px] text-ink-3">{project.code} · {project.location || 'Site location not set'}</span>
                      {typeof project.progress === 'number' && project.progress > 0 && <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-surface-3"><span className="block h-full rounded-full bg-gold-bright" style={{ width: `${project.progress}%` }} /></span>}
                    </span>
                  </DropdownMenuItem>
                )
              })}
            </div>
            {!singleProject && <DropdownMenuSeparator />}
            {!singleProject && <DropdownMenuItem onSelect={() => switchProject('all')} className={cn('items-start py-2', projectId === 'all' && 'bg-gold-soft')}>
              <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border', projectId === 'all' ? 'border-gold-bright bg-gold-bright text-[#13213A]' : 'border-line')}>{projectId === 'all' && <Check size={10} strokeWidth={3} />}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-ink">All authorized projects</span>
                <span className="block text-[10.5px] text-ink-3">Combined portfolio view · read-only for changes</span>
              </span>
            </DropdownMenuItem>}
            {context && <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[10px] text-ink-3"><span className="min-w-0 truncate">Signed in as <span className="font-semibold text-ink-2">{context.name ?? context.actorId}</span>{context.departmentLabel ? ` · ${context.departmentLabel}` : ''}</span><span className="shrink-0 font-mono uppercase">{context.roleLabel ?? context.role.replace('_', ' ')}</span></div>}
          </DropdownMenuContent>
        </DropdownMenu>

        <button type="button" onClick={() => openCommandPalette('')} className="group ml-auto flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[0.7rem] border border-line bg-surface-2/60 px-3 text-left text-[12px] text-ink-3 transition-colors hover:border-ink-3/40 hover:bg-surface-2 md:max-w-[330px] lg:max-w-[380px]">
          <Search size={15} className="shrink-0 text-ink-3 transition-colors group-hover:text-gold" />
          <span className="hidden flex-1 truncate md:block">Search workers, permits, inspections…</span>
          <span className="hidden items-center gap-0.5 md:flex"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
        </button>

        <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="hidden h-9 items-center gap-1.5 rounded-[0.7rem] px-2.5 text-[11.5px] font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink md:inline-flex" aria-label="Global reporting period">
                <CalendarDays size={15} className="text-ink-3" />
                <span>{periodLabels[period]}</span>
                <ChevronDown size={12} className="text-ink-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-[200px]">
              <DropdownMenuLabel>Global reporting period</DropdownMenuLabel>
              {periods.map((item) => (
                <DropdownMenuItem key={item} onSelect={() => setPeriod(item)} className={cn(period === item && 'bg-gold-soft')}>
                  <CalendarDays size={13} className={period === item ? 'text-gold' : ''} />{periodLabels[item]}{period === item && <Check size={13} className="ml-auto text-gold" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Tooltip content="Biggie — your 3D safety companion">
            <IconButton label="Open Biggie assistant from top bar" onClick={() => openAI()} className="hidden overflow-hidden rounded-full p-0 sm:inline-grid">
              <span className="pointer-events-none grid size-8 place-items-center overflow-hidden rounded-full bg-[radial-gradient(circle_at_50%_28%,#FFFFFF_0%,#E9E8F8_58%,#CFE0F7_100%)] ring-1 ring-gold-bright/40">
                <Biggie3D size={32} view="bust" className="pointer-events-none" />
              </span>
            </IconButton>
          </Tooltip>

          <Tooltip content={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            <IconButton label="Toggle colour theme" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>
              {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </IconButton>
          </Tooltip>

          <button type="button" onClick={() => setNotificationsOpen(true)} className="relative grid size-9 place-items-center rounded-[0.7rem] text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
            <Bell size={17} />
            {unread > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full border-2 border-[var(--topbar)] bg-critical px-1 text-[8.5px] font-extrabold leading-none text-white">{unread > 9 ? '9+' : unread}</span>}
          </button>

          <Tooltip content="Help & support">
            <IconButton label="Help and support" onClick={() => navigate('support-tickets')} className="hidden sm:inline-grid"><HelpCircle size={17} /></IconButton>
          </Tooltip>

          <div className="mx-1 hidden h-6 w-px bg-line sm:block" />

          {hasQuickActions && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="primary" size="sm" className="h-9 px-2.5 sm:px-3.5" icon={<Plus size={15} strokeWidth={2.4} />}>
                <span className="hidden sm:inline">Quick create</span>
                <ChevronDown size={12} className="hidden opacity-70 sm:block" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="muted-scroll max-h-[70dvh] w-[248px] overflow-y-auto p-2">
              <DropdownMenuLabel>Create a new record</DropdownMenuLabel>
              {quickCreateItems.map((item) => {
                const Icon = item.icon
                return (
                  <DropdownMenuItem key={item.key} onSelect={() => item.create && openQuickCreate(item.create)} className="py-2">
                    <span className="grid size-6 place-items-center rounded-md bg-surface-3 text-ink-2"><Icon size={13} /></span>
                    <span className="flex-1 truncate font-semibold text-ink">{item.create?.label}</span>
                    <span className="font-mono text-[9px] text-ink-3">{item.create?.prefix}</span>
                  </DropdownMenuItem>
                )
              })}
              {(canRegisterWorker || canLaunchGate) && quickCreateItems.length > 0 && <DropdownMenuSeparator />}
              {canRegisterWorker && <DropdownMenuItem onSelect={() => navigate('worker-registration')} className="py-2"><span className="grid size-6 place-items-center rounded-md bg-gold-soft text-gold"><UserPlus size={13} /></span><span className="flex-1 font-semibold text-ink">Register worker</span></DropdownMenuItem>}
              {canLaunchGate && <DropdownMenuItem onSelect={() => navigate('worker-entry')} className="py-2"><span className="grid size-6 place-items-center rounded-md bg-info-soft text-info"><ScanLine size={13} /></span><span className="flex-1 font-semibold text-ink">Launch gate terminal</span></DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
          )}
        </div>
      </header>

      <Dialog open={notificationsOpen} onOpenChange={setNotificationsOpen}>
        <DialogContent variant="sheet" className="max-w-[440px] p-0">
          <DialogHeader className="sticky top-0 z-10 bg-surface px-5 pb-3.5 pt-4">
            <div className="flex items-center justify-between gap-2 pr-8">
              <div>
                <DialogTitle className="flex items-center gap-2">Notifications {unread > 0 && <Badge tone="critical">{unread} new</Badge>}</DialogTitle>
                <DialogDescription className="mt-0.5">Alerts and approvals for {projectId === 'all' ? 'all authorized projects' : activeProject?.name ?? 'the active project'}</DialogDescription>
              </div>
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              {(['all', 'unread'] as const).map((filter) => (
                <button key={filter} type="button" onClick={() => setNotifFilter(filter)} className={cn('rounded-lg px-2.5 py-1 text-[11px] font-bold capitalize transition-colors', notifFilter === filter ? 'bg-gold-soft text-gold' : 'text-ink-2 hover:bg-surface-3')}>{filter === 'all' ? `All ${notifications.length}` : `Unread ${unread}`}</button>
              ))}
              <button type="button" onClick={markAll} disabled={!unread} className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-ink-2 hover:bg-surface-3 hover:text-ink disabled:opacity-40"><CheckCheck size={13} />Mark all read</button>
            </div>
          </DialogHeader>
          <div className="space-y-2 p-4">
            {notificationsQuery.isLoading && Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="rounded-xl border border-line-soft p-3"><div className="flex gap-3"><Skeleton className="size-8 rounded-lg" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-2/3" /><Skeleton className="h-2.5 w-full" /><Skeleton className="h-2.5 w-1/3" /></div></div></div>
            ))}
            {notificationsQuery.isError && <ErrorState message={(notificationsQuery.error as Error).message} onRetry={() => notificationsQuery.refetch()} compact />}
            {!notificationsQuery.isLoading && !notificationsQuery.isError && visibleNotifications.length === 0 && (
              <EmptyState icon={<CheckCheck size={21} />} title={notifFilter === 'unread' ? 'You are all caught up' : 'No notifications yet'} description={notifFilter === 'unread' ? 'New alerts and approvals will appear here.' : 'Operational alerts for this project scope will show up here.'} />
            )}
            {visibleNotifications.map((item) => <NotificationItem key={item.id} item={item} onOpen={openNotification} />)}
          </div>
          <div className="sticky bottom-0 border-t border-line-soft bg-surface p-4">
            <Button variant="secondary" size="sm" className="w-full" onClick={() => { setNotificationsOpen(false); navigate('notifications') }}>Open notification centre <ArrowRight size={13} /></Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
