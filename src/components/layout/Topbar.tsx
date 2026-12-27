import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import * as MenuPrimitive from '@radix-ui/react-dropdown-menu'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import { Bell, Check, ChevronsUpDown, Plus, ScanLine, Search, UserPlus, type LucideIcon } from 'lucide-react'
import { useApp } from '../../lib/app-context'
import { useTheme, type TextSize } from '../../lib/theme'
import { canCreateType, canViewNavItem, navByKey, navGroupLabel, quickCreateGroups } from '../../lib/navigation'
import type { ThemeMode } from '../../lib/types'
import { cn, statusTone } from '../../lib/utils'
import { ShieldMark } from '../brand/Logo'
import { Badge, IconButton, ProgressBar } from '../ui/primitives'
import { Tooltip } from '../ui/controls'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/menu'
import { useToast } from '../ui/toast'
import { UnreadCount, useUnreadNotifications } from './Notifications'

/*
 * The pieces of the app frame that are not the side menu itself:
 *   - DisplayChoices: theme and text size, for the account menu;
 *   - QuickCreateMenu: the "+" that starts a new record from anywhere;
 *   - ProjectSwitcher: the site you are working on, at the head of the side menu and of the phone's top bar;
 *   - MobileTopbar: the slim bar at the top of a phone or tablet.
 * Wide screens have no top bar: the page starts at the top of the window and the side menu holds the tools.
 */

/* ------------------------------------------------------------------------------------------------------------------
 * Display: theme and text size
 * ---------------------------------------------------------------------------------------------------------------- */

/** One choice on a switch inside a menu. Choosing keeps the menu open, so the change can be seen. */
function SwitchChoice({ value, children, label }: { value: string; children: ReactNode; label?: string }) {
  return (
    <MenuPrimitive.RadioItem
      value={value}
      aria-label={label}
      onSelect={(event) => event.preventDefault()}
      className="flex h-8 flex-1 cursor-pointer select-none items-center justify-center rounded-[0.4375rem] px-1 text-label font-semibold text-ink-2 outline-none transition-colors data-[highlighted]:text-ink data-[state=checked]:bg-surface data-[state=checked]:text-ink data-[state=checked]:shadow-xs dark:data-[state=checked]:bg-line-control"
    >
      {children}
    </MenuPrimitive.RadioItem>
  )
}

const switchTrack = 'mx-2 mb-1.5 flex rounded-lg bg-surface-3 p-[3px]'

/** Theme and text size, as two small switches. Used in the account menu. */
export function DisplayChoices() {
  const { theme, setTheme, textSize, setTextSize } = useTheme()
  return (
    <>
      <DropdownMenuLabel>Screen</DropdownMenuLabel>
      <MenuPrimitive.RadioGroup value={theme} onValueChange={(value) => setTheme(value as ThemeMode)} className={switchTrack}>
        <SwitchChoice value="light">Light</SwitchChoice>
        <SwitchChoice value="dark">Dark</SwitchChoice>
        <SwitchChoice value="system" label="Match this device">Auto</SwitchChoice>
      </MenuPrimitive.RadioGroup>
      <DropdownMenuLabel>Text size</DropdownMenuLabel>
      <MenuPrimitive.RadioGroup value={textSize} onValueChange={(value) => setTextSize(value as TextSize)} className={switchTrack}>
        <SwitchChoice value="normal">Normal</SwitchChoice>
        <SwitchChoice value="large">Large</SwitchChoice>
        <SwitchChoice value="larger">Larger</SwitchChoice>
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
 * Start a new record from anywhere: the "+" beside the search field. Entries sit under the side menu's headings.
 * Arrow keys move, Enter chooses, Esc closes; typing filters the list.
 *   side - beside the search field in the side menu;   rail - in the folded side menu;   bar - in the phone's top bar.
 */
export function QuickCreateMenu({ variant }: { variant: 'side' | 'rail' | 'bar' }) {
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
        icon: item.icon,
        haystack: [item.create!.label, item.label, item.description, item.keywords, group.label].join(' ').toLowerCase(),
        run: () => openQuickCreate(item.create!),
      })),
    }))
    // Two things that open a page instead of a form, listed with the group they belong to.
    const addPageEntry = (groupId: string, key: string, label: string, icon: LucideIcon) => {
      const item = navByKey[key]
      const entry: CreateEntry = { id: `open-${key}`, label, icon, haystack: [label, item.label, item.description, item.keywords].join(' ').toLowerCase(), run: () => navigate(key), warm: () => warmPage(key) }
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

  const beside = variant !== 'bar'
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <Tooltip content={open ? null : 'New record'} side={beside ? 'right' : 'bottom'}>
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            data-tour="quick-create"
            aria-label="New record"
            className={cn(
              'grid shrink-0 place-items-center text-ink transition-colors',
              variant === 'rail' ? 'size-11 rounded-lg hover:bg-[var(--nav-hover)] data-[state=open]:bg-[var(--nav-hover)]' : 'size-10 rounded-lg border border-line-control bg-surface hover:bg-surface-2 data-[state=open]:bg-surface-2',
            )}
          >
            <Plus size={19} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </PopoverPrimitive.Trigger>
      </Tooltip>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side={beside ? 'right' : 'bottom'}
          align={beside ? 'start' : 'end'}
          sideOffset={8}
          collisionPadding={12}
          aria-label="New record"
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(event) => { event.preventDefault(); (searchable ? inputRef.current : listRef.current)?.focus({ preventScroll: true }) }}
          className="z-[120] flex max-h-[min(34rem,var(--radix-popover-content-available-height))] w-[min(21rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-pop outline-none data-[state=open]:animate-scale-in"
        >
          {searchable && (
            <div className="flex shrink-0 items-center gap-2.5 border-b border-line-soft px-3.5">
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
                      className={cn('flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2.5 py-2', active && 'bg-surface-3')}
                    >
                      <Icon size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
                      <span className="min-w-0 flex-1 text-ui font-medium leading-snug text-ink">{entry.label}</span>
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
 * The site you are working on
 * ---------------------------------------------------------------------------------------------------------------- */

/**
 * The SANTRA mark and name with the site's name under it: the head of the side menu and of the phone's top bar.
 * With one project it simply opens the dashboard. With more it is the project switcher.
 */
export function ProjectSwitcher({ className }: { className?: string }) {
  const { projectId, setProjectId, projects, navigate, warmPage } = useApp()
  const toast = useToast()
  const activeProject = useMemo(() => projects.find((project) => project.id === projectId), [projects, projectId])
  // One project means one site to control: no portfolio scope to switch to.
  const singleProject = projects.length <= 1
  const allProjects = projectId === 'all'
  const projectName = allProjects ? 'All projects' : activeProject?.name ?? (projects.length ? 'Choose a project' : 'Your site')

  const switchProject = (id: string) => {
    if (id === projectId) return
    setProjectId(id)
    const next = projects.find((project) => project.id === id)
    toast.toast(id === 'all'
      ? { title: 'Showing all projects', description: 'You can look at everything. To add or change a record, choose one project.', variant: 'info', duration: 3200 }
      : { title: `Switched to ${next?.name ?? id}`, description: 'Everything you see and add now belongs to this project.', variant: 'info', duration: 3200 })
  }

  const face = (
    <>
      <ShieldMark size={30} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {/* The product's name in spaced capitals (its wordmark), then the site it is running for. */}
        <span className="text-[0.6875rem] font-bold leading-none text-ink-3" style={{ letterSpacing: '0.2em' }} aria-hidden="true">SANTRA</span>
        <span className="truncate text-ui font-bold leading-tight text-ink">{projectName}</span>
      </span>
    </>
  )
  const shape = cn('flex h-11 min-w-0 items-center gap-2.5 rounded-lg px-1.5 text-left transition-colors hover:bg-[var(--nav-hover)]', className)

  if (singleProject) {
    return (
      <button type="button" data-tour="project" onClick={() => navigate('dashboard')} onPointerEnter={() => warmPage('dashboard')} onFocus={() => warmPage('dashboard')} aria-label={`${projectName}. Open the dashboard`} className={shape}>
        {face}
      </button>
    )
  }

  const tick = (on: boolean) => (
    <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-[5px] border', on ? 'border-action bg-action text-on-action' : 'border-line-strong bg-input')} aria-hidden="true">
      {on && <Check size={14} strokeWidth={3} />}
    </span>
  )

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-tour="project" aria-label={`Project: ${projectName}. Switch project`} className={cn(shape, 'data-[state=open]:bg-[var(--nav-hover)]')}>
          {face}
          <ChevronsUpDown size={15} className="mr-0.5 shrink-0 text-ink-3" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[min(21rem,calc(100vw-1.5rem))]">
        <DropdownMenuLabel>{`Projects you can open (${projects.length})`}</DropdownMenuLabel>
        <div className="muted-scroll max-h-[19rem] overflow-y-auto">
          {projects.map((project) => {
            const active = project.id === projectId
            return (
              <DropdownMenuItem key={project.id} onSelect={() => switchProject(project.id)} className={cn('items-start', active && 'bg-info-soft')}>
                {tick(active)}
                <span className="min-w-0 flex-1">
                  <span className="flex items-start justify-between gap-2"><span className="min-w-0 break-words font-semibold text-ink">{project.name}</span><Badge tone={statusTone(project.status)} className="shrink-0">{project.status}</Badge></span>
                  {project.location && <span className="mt-0.5 block text-meta leading-snug text-ink-2">{project.location}</span>}
                  {typeof project.progress === 'number' && project.progress > 0 && <ProgressBar value={project.progress} className="mt-2" label={`${project.name} progress`} />}
                </span>
              </DropdownMenuItem>
            )
          })}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => switchProject('all')} className={cn('items-start', allProjects && 'bg-info-soft')}>
          {tick(allProjects)}
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-ink">All projects</span>
            <span className="mt-0.5 block text-meta leading-snug text-ink-2">See every project together. To add or change a record, choose one project.</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * Phones and tablets: the slim bar at the top
 * ---------------------------------------------------------------------------------------------------------------- */

/** The site on the left; notifications and "+" on the right. Everything else is in the Menu (the bottom bar). */
export function MobileTopbar({ onOpenNotifications }: { onOpenNotifications: () => void }) {
  const unread = useUnreadNotifications()
  return (
    <header className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-1.5 border-b border-line-soft bg-canvas pl-2 pr-3 pt-[env(safe-area-inset-top)] [--nav-hover:var(--surface-2)] sm:pl-4 sm:pr-5">
      <ProjectSwitcher className="max-w-full flex-1" />
      <IconButton label={unread ? `Notifications, ${unread} new` : 'Notifications'} data-tour="notifications" onClick={onOpenNotifications} className="relative">
        <Bell size={20} aria-hidden="true" />
        <UnreadCount count={unread} className="absolute right-0.5 top-0.5" />
      </IconButton>
      <QuickCreateMenu variant="bar" />
    </header>
  )
}
