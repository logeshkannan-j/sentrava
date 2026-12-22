import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as MenuPrimitive from '@radix-ui/react-dropdown-menu'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import {
  Bell, Bot, Building2, Check, CheckCheck, ChevronDown, ChevronsUpDown, CircleHelp, Compass, Ellipsis, LifeBuoy, MonitorCog, Plus, ScanLine, Search, UserPlus,
  type LucideIcon,
} from 'lucide-react'
import { startGuidedTour } from '../../lib/tour'
import { useApp } from '../../lib/app-context'
import { useTheme, type TextSize } from '../../lib/theme'
import { getNotifications, getSettings, markNotificationsRead } from '../../lib/api'
import { canCreateType, canViewNavItem, navByKey, navGroupLabel, navKeyForLink, quickCreateGroups } from '../../lib/navigation'
import type { NotificationRow, ThemeMode } from '../../lib/types'
import { cn, formatRelative, severityTone, statusTone } from '../../lib/utils'
import { Badge, Button, IconButton, Kbd, ProgressBar, SignMark } from '../ui/primitives'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/menu'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog'
import { EmptyState, ErrorState, Skeleton } from '../ui/states'
import { SegmentedControl } from '../ui/tabs'
import { useToast } from '../ui/toast'

/* ------------------------------------------------------------------------------------------------------------------
 * Display: theme and text size
 * ---------------------------------------------------------------------------------------------------------------- */

/** One choice in a group where only one can be chosen. Choosing keeps the menu open, so the change can be seen. */
function ChoiceItem({ value, children, hint }: { value: string; children: ReactNode; hint?: string }) {
  return (
    <MenuPrimitive.RadioItem
      value={value}
      onSelect={(event) => event.preventDefault()}
      className="group relative flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-md py-2 pl-9 pr-2.5 text-ui font-medium text-ink outline-none transition-colors data-[highlighted]:bg-surface-3"
    >
      <span className="absolute left-2.5 grid size-4.5 place-items-center rounded-full border border-line-strong bg-input group-data-[state=checked]:border-action group-data-[state=checked]:bg-action" aria-hidden="true">
        <MenuPrimitive.ItemIndicator><span className="block size-1.5 rounded-full bg-on-action" /></MenuPrimitive.ItemIndicator>
      </span>
      <span className="flex-1">{children}</span>
      {hint && <span className="text-meta text-ink-3">{hint}</span>}
    </MenuPrimitive.RadioItem>
  )
}

/** Theme and text size, as two groups of choices. Used in the Display menu and, on a phone, in the More menu. */
function DisplayChoices() {
  const { theme, setTheme, textSize, setTextSize } = useTheme()
  return (
    <>
      <DropdownMenuLabel>Theme</DropdownMenuLabel>
      <MenuPrimitive.RadioGroup value={theme} onValueChange={(value) => setTheme(value as ThemeMode)}>
        <ChoiceItem value="light">Light</ChoiceItem>
        <ChoiceItem value="dark">Dark</ChoiceItem>
        <ChoiceItem value="system">Match device</ChoiceItem>
      </MenuPrimitive.RadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Text size</DropdownMenuLabel>
      <MenuPrimitive.RadioGroup value={textSize} onValueChange={(value) => setTextSize(value as TextSize)}>
        <ChoiceItem value="normal">Normal</ChoiceItem>
        <ChoiceItem value="large">Large</ChoiceItem>
        <ChoiceItem value="larger">Larger</ChoiceItem>
      </MenuPrimitive.RadioGroup>
    </>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * Quick create
 * ---------------------------------------------------------------------------------------------------------------- */

interface CreateEntry {
  id: string
  label: string
  description: string
  icon: LucideIcon
  /** Everything the search box looks through, in lower case. */
  haystack: string
  run: () => void
  warm?: () => void
}

interface CreateGroup {
  id: string
  label: string
  entries: CreateEntry[]
}

/** More entries than this and the menu gets a search box. */
const SEARCH_ABOVE = 8

/**
 * The one primary button of the frame: start a new record. Entries sit under the side menu's headings, each
 * with a line saying what it is for. Arrow keys move, Enter chooses, Esc closes; typing filters the list.
 */
function QuickCreateMenu() {
  const { context, openQuickCreate, navigate, warmPage } = useApp()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()

  const groups = useMemo<CreateGroup[]>(() => {
    const result: CreateGroup[] = quickCreateGroups(context).map((group) => ({
      id: group.id,
      label: group.label,
      entries: group.items.map((item) => ({
        id: `create-${item.key}`,
        label: item.create!.label,
        description: item.description,
        icon: item.icon,
        haystack: [item.create!.label, item.label, item.description, item.keywords, group.label].join(' ').toLowerCase(),
        run: () => openQuickCreate(item.create!),
      })),
    }))
    // Two things that open a page instead of a form, listed with the group they belong to.
    const addPageEntry = (groupId: string, key: string, label: string, icon: LucideIcon) => {
      const item = navByKey[key]
      const entry: CreateEntry = { id: `open-${key}`, label, description: item.description, icon, haystack: [label, item.label, item.description, item.keywords].join(' ').toLowerCase(), run: () => navigate(key), warm: () => warmPage(key) }
      const group = result.find((candidate) => candidate.id === groupId)
      if (group) group.entries.unshift(entry)
      else result.push({ id: groupId, label: navGroupLabel(groupId), entries: [entry] })
    }
    if (canViewNavItem(navByKey['worker-registration'], context) && canCreateType('worker', context)) addPageEntry('workforce', 'worker-registration', 'Register a new worker', UserPlus)
    if (context?.canUseGate) addPageEntry('security', 'worker-entry', 'Open the gate terminal', ScanLine)
    return result
  }, [context, openQuickCreate, navigate, warmPage])

  const total = useMemo(() => groups.reduce((sum, group) => sum + group.entries.length, 0), [groups])
  const searchable = total > SEARCH_ABOVE
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return groups
    return groups
      .map((group) => ({ ...group, entries: group.entries.filter((entry) => words.every((word) => entry.haystack.includes(word))) }))
      .filter((group) => group.entries.length > 0)
  }, [groups, query])
  const flat = useMemo(() => shown.flatMap((group) => group.entries), [shown])
  const activeEntry = flat[Math.min(activeIndex, flat.length - 1)] as CreateEntry | undefined

  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open, shown])

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) { setQuery(''); setActiveIndex(0) }
  }
  const choose = (entry: CreateEntry | undefined) => {
    if (!entry) return
    setOpen(false)
    entry.run()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = flat.length - 1
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((index) => (index >= last ? 0 : index + 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => (index <= 0 ? last : index - 1)) }
    else if (event.key === 'Home' && !query) { event.preventDefault(); setActiveIndex(0) }
    else if (event.key === 'End' && !query) { event.preventDefault(); setActiveIndex(Math.max(0, last)) }
    else if (event.key === 'Enter') { event.preventDefault(); choose(activeEntry) }
  }

  if (!total) return null

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <Button variant="primary" className="px-3 md:px-4" icon={<Plus size={18} strokeWidth={2.4} aria-hidden="true" />} data-tour="quick-create" aria-label="Quick create" title="Quick create: start a new record">
          <span className="hidden md:inline">Quick create</span>
          <ChevronDown size={15} className="hidden md:block" aria-hidden="true" />
        </Button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          aria-label="Quick create"
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(event) => { event.preventDefault(); (searchable ? inputRef.current : listRef.current)?.focus({ preventScroll: true }) }}
          className="z-[120] flex max-h-[min(36rem,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-lg border border-line bg-surface text-ink shadow-pop outline-none data-[state=open]:animate-scale-in"
        >
          {searchable && (
            <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-3">
              <Search size={17} className="shrink-0 text-ink-3" aria-hidden="true" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => { setQuery(event.target.value); setActiveIndex(0) }}
                placeholder="What do you want to add?"
                aria-label="Search what to add"
                role="combobox"
                aria-expanded="true"
                aria-autocomplete="list"
                aria-controls={listId}
                aria-activedescendant={activeEntry ? `${listId}-${activeEntry.id}` : undefined}
                autoComplete="off"
                spellCheck={false}
                className="h-12 w-full bg-transparent text-body text-ink outline-none placeholder:text-ink-3"
              />
            </div>
          )}
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="Things you can add"
            tabIndex={searchable ? -1 : 0}
            aria-activedescendant={!searchable && activeEntry ? `${listId}-${activeEntry.id}` : undefined}
            className="muted-scroll min-h-0 flex-1 overflow-y-auto p-1.5 outline-none"
          >
            {flat.length === 0 && (
              <p className="px-3 py-6 text-ui leading-relaxed text-ink-2">Nothing matches “{query.trim()}”. Try another word, such as “permit” or “inspection”.</p>
            )}
            {shown.map((group) => (
              <div key={group.id} role="group" aria-labelledby={`${listId}-group-${group.id}`}>
                <div id={`${listId}-group-${group.id}`} className="px-2.5 pb-1 pt-2.5 text-meta font-semibold text-ink-3">{group.label}</div>
                {group.entries.map((entry) => {
                  const index = flat.indexOf(entry)
                  const active = entry === activeEntry
                  const Icon = entry.icon
                  return (
                    <div
                      key={entry.id}
                      id={`${listId}-${entry.id}`}
                      role="option"
                      aria-selected={active}
                      onPointerMove={() => { if (!active) setActiveIndex(index) }}
                      onPointerDown={entry.warm}
                      onClick={() => choose(entry)}
                      className={cn('flex min-h-12 cursor-pointer items-start gap-3 rounded-md px-2.5 py-2', active && 'bg-surface-3')}
                    >
                      <Icon size={18} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-ui font-semibold leading-snug text-ink">{entry.label}</span>
                        <span className="mt-0.5 line-clamp-2 block text-meta leading-snug text-ink-2">{entry.description}</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * Notifications
 * ---------------------------------------------------------------------------------------------------------------- */

function NotificationItem({ item, onOpen }: { item: NotificationRow; onOpen: (item: NotificationRow) => void }) {
  const pageKey = navKeyForLink(item.link)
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
          <span className="mt-1 flex flex-wrap gap-x-3 text-meta text-ink-3">
            <span>{formatRelative(item.createdAt)}</span>
            {pageKey && <span>Opens {navByKey[pageKey].label}</span>}
          </span>
        </span>
      </button>
    </li>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * The top bar: a plain light tool strip
 * ---------------------------------------------------------------------------------------------------------------- */

export function Topbar() {
  const { projectId, setProjectId, context, projects, openCommandPalette, navigate, openAI, warmCommandPalette, warmPage } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all')

  const activeProject = useMemo(() => projects.find((project) => project.id === projectId), [projects, projectId])
  const notificationsQuery = useQuery({ queryKey: ['notifications', projectId], queryFn: ({ signal }) => getNotifications(signal), retry: 1 })
  const notifications = notificationsQuery.data?.notifications ?? []
  const unread = notifications.filter((item) => !item.read).length
  const visibleNotifications = notifFilter === 'unread' ? notifications.filter((item) => !item.read) : notifications
  const settingsQuery = useQuery({ queryKey: ['settings', projectId], queryFn: ({ signal }) => getSettings(signal), staleTime: 300_000, retry: 1 })
  const orgName = settingsQuery.data?.settings.orgName?.trim() || 'SENTRAVA Infra Projects'
  // One project means one site to control: no portfolio scope to switch to.
  const singleProject = projects.length === 1
  const allProjects = projectId === 'all'
  const projectName = allProjects ? 'All projects' : activeProject?.name ?? 'Choose a project'
  const canGetHelp = canViewNavItem(navByKey['support-tickets'], context)

  const switchProject = (id: string) => {
    if (id === projectId) return
    setProjectId(id)
    const next = projects.find((project) => project.id === id)
    toast.toast(id === 'all'
      ? { title: 'Showing all projects', description: 'You can look at everything. To add or change a record, choose one project.', variant: 'info', duration: 3200 }
      : { title: `Switched to ${next?.name ?? id}`, description: 'Everything you see and add now belongs to this project.', variant: 'info', duration: 3200 })
  }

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
    setNotificationsOpen(false)
    if (target && canViewNavItem(navByKey[target], context)) navigate(target)
  }

  const tick = (on: boolean) => (
    <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm border', on ? 'border-action bg-action text-on-action' : 'border-line-strong bg-input')} aria-hidden="true">
      {on && <Check size={14} strokeWidth={3} />}
    </span>
  )

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 items-center gap-1.5 border-b border-line bg-surface px-3 sm:gap-2 sm:px-5 lg:px-6">
        {/* Which site you are working on */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" data-tour="project" className="group flex h-11 min-w-0 shrink items-center gap-2.5 rounded-lg px-2 text-left transition-colors hover:bg-surface-2 data-[state=open]:bg-surface-2" aria-label={`Project: ${projectName}. ${singleProject ? 'See its details' : 'Switch project'}`}>
              <Building2 size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
              <span className="flex min-w-0 flex-col">
                <span className="hidden max-w-[14rem] truncate text-meta leading-tight text-ink-3 md:block">{orgName}</span>
                <span className="max-w-[11rem] truncate text-ui font-semibold leading-tight text-ink sm:max-w-[16rem]">{projectName}</span>
              </span>
              <ChevronsUpDown size={15} className="shrink-0 text-ink-3" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[min(21rem,calc(100vw-1.5rem))]">
            <div className="px-2.5 pb-2 pt-1.5">
              <div className="text-meta font-semibold text-ink-3">Organization</div>
              <div className="truncate text-body font-semibold text-ink">{orgName}</div>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{singleProject ? 'Project' : `Projects you can open (${projects.length})`}</DropdownMenuLabel>
            <div className="muted-scroll max-h-[19rem] overflow-y-auto">
              {projects.map((project) => {
                const active = project.id === projectId
                return (
                  <DropdownMenuItem key={project.id} onSelect={() => switchProject(project.id)} className={cn('items-start', active && 'bg-info-soft')}>
                    {tick(active)}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2"><span className="min-w-0 break-words font-semibold text-ink">{project.name}</span><Badge tone={statusTone(project.status)} className="shrink-0">{project.status}</Badge></span>
                      <span className="mt-0.5 block text-meta leading-snug text-ink-2">{project.location || 'Site location not set'}</span>
                      {typeof project.progress === 'number' && project.progress > 0 && <ProgressBar value={project.progress} className="mt-2" label={`${project.name} progress`} />}
                    </span>
                  </DropdownMenuItem>
                )
              })}
            </div>
            {!singleProject && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => switchProject('all')} className={cn('items-start', allProjects && 'bg-info-soft')}>
                  {tick(allProjects)}
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">All projects</span>
                    <span className="mt-0.5 block text-meta leading-snug text-ink-2">See every project together. To add or change a record, choose one project.</span>
                  </span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Search: opens the command palette. A field on wide screens, in the More menu on a phone. */}
        <button
          type="button"
          data-tour="search"
          aria-label="Search workers, permits and pages"
          onClick={() => openCommandPalette('')}
          onPointerEnter={warmCommandPalette}
          onFocus={warmCommandPalette}
          className="ml-2 hidden h-10 min-w-0 max-w-[26rem] flex-1 items-center gap-2.5 rounded-lg border border-line-strong bg-input px-3 text-left text-ui text-ink-3 transition-colors hover:border-ink-3 md:flex"
        >
          <Search size={17} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Search workers, permits, pages</span>
          <span className="hidden shrink-0 items-center gap-1 lg:flex"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
        </button>

        <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          <Button variant="ghost" className="hidden px-2.5 md:inline-flex" icon={<Bot size={19} aria-hidden="true" />} onClick={() => openAI()} data-tour="biggie" aria-label="Ask Biggie" title="Ask Biggie, the safety assistant">
            <span className="hidden xl:inline">Ask Biggie</span>
          </Button>

          <IconButton label={unread ? `Notifications, ${unread} new` : 'Notifications'} data-tour="notifications" onClick={() => setNotificationsOpen(true)} className="relative">
            <Bell size={19} aria-hidden="true" />
            {unread > 0 && <span className="tabular absolute right-0 top-0.5 grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-sm bg-critical px-1 text-micro font-bold leading-none text-on-critical" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
          </IconButton>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="Help" className="hidden md:inline-grid" data-tour="help"><CircleHelp size={19} aria-hidden="true" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[15rem]">
              <DropdownMenuItem onSelect={() => startGuidedTour()}><Compass size={16} className="text-ink-3" />Show me around</DropdownMenuItem>
              {canGetHelp && <DropdownMenuItem onSelect={() => navigate('support-tickets')}><LifeBuoy size={16} className="text-ink-3" />Help and support</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="Display: theme and text size" className="hidden md:inline-grid" data-tour="display"><MonitorCog size={19} aria-hidden="true" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[15rem]">
              <DisplayChoices />
            </DropdownMenuContent>
          </DropdownMenu>

          {/* On a phone: everything that does not fit, in one menu. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="More: search, help and display" className="md:hidden" data-tour="more"><Ellipsis size={20} aria-hidden="true" /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="muted-scroll max-h-[var(--radix-dropdown-menu-content-available-height)] w-[16.5rem] overflow-y-auto">
              <DropdownMenuItem onSelect={() => openCommandPalette('')} onPointerDown={warmCommandPalette}><Search size={16} className="text-ink-3" />Search</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openAI()}><Bot size={16} className="text-ink-3" />Ask Biggie</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => startGuidedTour()}><Compass size={16} className="text-ink-3" />Show me around</DropdownMenuItem>
              {canGetHelp && <DropdownMenuItem onSelect={() => navigate('support-tickets')}><LifeBuoy size={16} className="text-ink-3" />Help and support</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DisplayChoices />
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="mx-1 hidden h-6 w-px bg-line md:block" aria-hidden="true" />

          <QuickCreateMenu />
        </div>
      </header>

      <Dialog open={notificationsOpen} onOpenChange={setNotificationsOpen}>
        <DialogContent variant="sheet" className="flex max-w-[30rem] flex-col p-0">
          <DialogHeader className="shrink-0">
            <DialogTitle>Notifications</DialogTitle>
            <DialogDescription>Alerts and approvals for {allProjects ? 'all your projects' : activeProject?.name ?? 'this project'}.</DialogDescription>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl size="md" value={notifFilter} onChange={setNotifFilter} options={[{ value: 'all', label: `All (${notifications.length})` }, { value: 'unread', label: `New (${unread})` }]} />
              <Button variant="ghost" size="sm" icon={<CheckCheck size={16} aria-hidden="true" />} onClick={markAll} disabled={!unread}>Mark all as read</Button>
            </div>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {notificationsQuery.isLoading && (
              <div className="divide-y divide-line-soft">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div key={index} className="flex gap-3 px-5 py-4"><Skeleton className="size-4" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3 w-1/3" /></div></div>
                ))}
              </div>
            )}
            {notificationsQuery.isError && <div className="p-4"><ErrorState message={(notificationsQuery.error as Error).message} onRetry={() => notificationsQuery.refetch()} compact /></div>}
            {!notificationsQuery.isLoading && !notificationsQuery.isError && visibleNotifications.length === 0 && (
              <EmptyState
                icon={<Bell size={28} strokeWidth={1.6} />}
                title={notifFilter === 'unread' ? 'Nothing new' : 'No notifications yet'}
                description={notifFilter === 'unread' ? 'You have read everything. New alerts and approvals will show here.' : 'Alerts and approvals for this project will show here, such as a permit waiting for your signature.'}
              />
            )}
            {visibleNotifications.length > 0 && (
              <ul className="divide-y divide-line-soft">
                {visibleNotifications.map((item) => <NotificationItem key={item.id} item={item} onOpen={openNotification} />)}
              </ul>
            )}
          </div>
          <div className="shrink-0 border-t border-line-soft bg-surface-2 px-5 py-3.5">
            <Button variant="secondary" className="w-full" onPointerEnter={() => warmPage('notifications')} onClick={() => { setNotificationsOpen(false); navigate('notifications') }}>See all notifications</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
