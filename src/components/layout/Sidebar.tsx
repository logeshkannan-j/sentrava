import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { Bell, Bot, ChevronLeft, ChevronRight, ChevronsUpDown, Compass, EyeOff, LifeBuoy, LogIn, LogOut, Search, Settings, Users, X } from 'lucide-react'
import { useApp } from '../../lib/app-context'
import { startGuidedTour } from '../../lib/tour'
import { canViewNavItem, navByKey, workspaceIdForNavKey, workspaceViews, type NavItem, type WorkspaceView } from '../../lib/navigation'
import { cn, roleLabel } from '../../lib/utils'
import { Avatar } from '../ui/states'
import { ShieldMark } from '../brand/Logo'
import { IconButton, Kbd } from '../ui/primitives'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/menu'
import { UnreadCount, useUnreadNotifications } from './Notifications'
import { DisplayChoices, ProjectSwitcher, QuickCreateMenu } from './Topbar'

/*
 * The side menu: the one piece of app frame on a wide screen (there is no top bar).
 *
 * Open (16.5rem), from the top:
 *   - the site: the SANTRA mark with the site's name (the project switcher when there is more than one);
 *   - search (opens the search box, Ctrl K) with "+" beside it (start a new record);
 *   - the eight workspaces. One is open at a time and lists its pages; the page you are on is the black tag
 *     with the yellow dot. The workspace that holds it opens by itself;
 *   - Biggie, notifications and your account at the foot. The account menu also holds the display settings.
 * Folded (4.25rem) it is a column of icons, and a workspace opens as a flyout beside it. The round handle on the
 * menu's edge folds and unfolds it.
 * Phones and tablets get the same list as a drawer, opened from Menu in the bottom bar.
 */

const APP_VERSION = '2.0'
/** A workspace with more pages than this shows its section headings. */
const SECTION_LABELS_ABOVE = 8

interface ListControl {
  activeNav: string
  onSelect: (key: string) => void
  onWarm: (key: string) => void
}

function useAccount() {
  const { context } = useApp()
  const roleText = context?.roleLabel ?? roleLabel(context?.role ?? 'org_admin')
  const departmentText = context?.departmentLabel ?? ''
  const isSession = context?.authMode === 'session'
  // Without a sign-in the server acts as a built-in local account; show its role, never the account id.
  const displayName = isSession ? (context?.user?.name ?? context?.name ?? 'Workspace user') : (context?.role === 'org_admin' || !context?.role ? 'Local admin' : `Local ${roleText}`)
  const roleLine = departmentText && departmentText !== roleText ? `${roleText}, ${departmentText}` : roleText
  return { displayName, roleLine, isSession, signedInAs: context?.user?.email || context?.user?.username || displayName }
}

/**
 * A scrolling list that knows whether there is more above or below what is showing, so its edges can say so:
 * a line under the search box, and a fade over the foot of the list. Give `ref` to the list.
 */
function useScrollEdges() {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [edges, setEdges] = useState({ above: false, below: false })
  useEffect(() => {
    if (!node) return
    const measure = () => {
      const above = node.scrollTop > 1
      const below = node.scrollTop + node.clientHeight < node.scrollHeight - 1
      setEdges((seen) => (seen.above === above && seen.below === below ? seen : { above, below }))
    }
    measure()
    node.addEventListener('scroll', measure, { passive: true })
    // Opening a workspace or resizing the window changes what fits.
    const watcher = new ResizeObserver(measure)
    watcher.observe(node)
    if (node.firstElementChild) watcher.observe(node.firstElementChild)
    return () => { node.removeEventListener('scroll', measure); watcher.disconnect() }
  }, [node])
  return { ref: setNode, node, ...edges }
}

/** The fade over the foot of a list that has more below. Sits in a `relative` box around the list. */
function MoreBelow({ show }: { show: boolean }) {
  return <div aria-hidden="true" className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-nav to-transparent transition-opacity duration-150 motion-reduce:transition-none', show ? 'opacity-100' : 'opacity-0')} />
}

/** Scroll a list so its current page's row is in view (centred when it was out of view). Only the list moves. */
function keepActiveRowInView(box: HTMLElement | null) {
  if (!box) return
  const row = box.querySelector<HTMLElement>('[data-active="true"]')
  if (!row) return
  const rowBox = row.getBoundingClientRect()
  const listBox = box.getBoundingClientRect()
  if (rowBox.top >= listBox.top + 8 && rowBox.bottom <= listBox.bottom - 8) return
  box.scrollTop += rowBox.top - listBox.top - listBox.height / 2 + rowBox.height / 2
}

/** Scroll a list so the workspace that was just opened shows as many of its pages as fit. Only the list moves. */
function keepOpenWorkspaceInView(box: HTMLElement | null) {
  if (!box) return
  const group = box.querySelector<HTMLElement>('button[aria-expanded="true"]')?.closest('li')
  if (!group) return
  const groupBox = group.getBoundingClientRect()
  const listBox = box.getBoundingClientRect()
  const below = groupBox.bottom - (listBox.bottom - 16)
  if (below <= 0) return
  // Never so far that the workspace's own name leaves the top.
  box.scrollTop += Math.min(below, Math.max(0, groupBox.top - listBox.top - 4))
}

/** After a page or workspace change: the current page's row if it is on show, otherwise the workspace just opened. */
function keepMenuInView(box: HTMLElement | null) {
  if (!box) return
  if (box.querySelector('[data-active="true"]')) keepActiveRowInView(box)
  else keepOpenWorkspaceInView(box)
}

/* ------------------------------------------------------------------------------------------------------------------
 * Rows, shared by the open menu, the flyout and the phone drawer
 * ---------------------------------------------------------------------------------------------------------------- */

/** One page. The page you are on is a black tag with a yellow dot: the site's colours, used once. */
function PageRow({ item, active, onSelect, onWarm, touch = false, inset = true }: { item: NavItem; active: boolean; onSelect: () => void; onWarm: () => void; touch?: boolean; inset?: boolean }) {
  return (
    <button
      type="button"
      data-nav-row=""
      data-nav-key={item.key}
      data-active={active ? 'true' : undefined}
      aria-current={active ? 'page' : undefined}
      onClick={onSelect}
      onPointerEnter={onWarm}
      onPointerDown={onWarm}
      onFocus={onWarm}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg py-1.5 pr-2.5 text-left text-ui leading-snug transition-colors duration-100',
        inset ? 'pl-[2.625rem]' : 'pl-3',
        touch ? 'min-h-11' : 'min-h-9',
        active ? 'bg-ink font-semibold text-canvas' : 'font-medium text-ink-2 hover:bg-[var(--nav-hover)] hover:text-ink',
      )}
    >
      <span className="min-w-0 flex-1 break-words">{item.label}</span>
      {active && <span className="size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />}
    </button>
  )
}

/** A workspace's pages. Its section headings show only where the list is long enough to need them. */
function WorkspacePages({ view, list, prefix, touch = false, inset = true, labels }: { view: WorkspaceView; list: ListControl; prefix: string; touch?: boolean; inset?: boolean; labels?: boolean }) {
  const labelled = labels ?? (view.count > SECTION_LABELS_ABOVE && view.sections.length > 1)
  return (
    <>
      {view.sections.map((section, index) => {
        const headId = `${prefix}-head-${view.id}-${section.id}`
        return (
          <div key={section.id}>
            {labelled && (
              <div id={headId} className={cn('flex items-end pb-1 pr-2 text-meta font-semibold text-ink-3', inset ? 'pl-[2.625rem]' : 'pl-3', index === 0 ? 'min-h-7' : 'min-h-9')}>{section.label}</div>
            )}
            <ul aria-labelledby={labelled ? headId : undefined} aria-label={labelled ? undefined : section.label} className="space-y-px">
              {section.items.map((item) => (
                <li key={item.key}>
                  <PageRow item={item} active={item.key === list.activeNav} onSelect={() => list.onSelect(item.key)} onWarm={() => list.onWarm(item.key)} touch={touch} inset={inset} />
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </>
  )
}

/** The workspaces, one open at a time. */
function WorkspaceList({ views, openId, currentId, onToggle, list, prefix, touch = false }: { views: WorkspaceView[]; openId: string | null; currentId: string; onToggle: (id: string) => void; list: ListControl; prefix: string; touch?: boolean }) {
  return (
    <ul data-tour="workspaces" className="space-y-0.5">
      {views.map((view) => {
        const Icon = view.icon
        const open = view.id === openId
        const current = view.id === currentId
        const headId = `${prefix}-ws-${view.id}`
        const bodyId = `${prefix}-ws-pages-${view.id}`
        return (
          <li key={view.id}>
            <button
              type="button"
              id={headId}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => onToggle(view.id)}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-2.5 text-left transition-colors duration-100 hover:bg-[var(--nav-hover)]',
                touch ? 'min-h-12' : 'min-h-10',
                open || current ? 'text-ink' : 'text-ink-2 hover:text-ink',
              )}
            >
              <Icon size={19} strokeWidth={open || current ? 2.1 : 1.8} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-ui font-semibold">{view.label}</span>
              {/* Closed, the workspace that holds the page you are on keeps a dot. */}
              {current && !open && <span className="size-1.5 shrink-0 rounded-full bg-ink" aria-hidden="true" />}
              <ChevronRight size={15} className={cn('shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} aria-hidden="true" />
            </button>
            <div id={bodyId} role="region" aria-labelledby={headId} hidden={!open} className="pb-2 pt-0.5">
              {open && <WorkspacePages view={view} list={list} prefix={prefix} touch={touch} />}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** Opens the search box (Ctrl K), where any page, worker or permit can be found. */
function SearchButton({ onBefore, touch = false }: { onBefore?: () => void; touch?: boolean }) {
  const { openCommandPalette, warmCommandPalette } = useApp()
  return (
    <button
      type="button"
      data-tour="search"
      onClick={() => { onBefore?.(); openCommandPalette('') }}
      onPointerEnter={warmCommandPalette}
      onFocus={warmCommandPalette}
      className={cn('flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-line-control bg-surface px-3 text-left text-ui text-ink-3 transition-colors hover:border-line-strong hover:text-ink-2', touch ? 'h-11' : 'h-10')}
    >
      <Search size={17} className="shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">Search</span>
      {!touch && <Kbd>Ctrl K</Kbd>}
    </button>
  )
}

/** A tool at the foot of the menu: Biggie, notifications. */
function FootRow({ icon, label, onClick, trailing, tour, touch = false }: { icon: ReactNode; label: string; onClick: () => void; trailing?: ReactNode; tour?: string; touch?: boolean }) {
  return (
    <button type="button" data-tour={tour} onClick={onClick} className={cn('flex w-full items-center gap-3 rounded-lg px-2.5 text-left text-ui font-medium text-ink-2 transition-colors duration-100 hover:bg-[var(--nav-hover)] hover:text-ink', touch ? 'min-h-12' : 'min-h-10')}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * The account menu, at the foot: who you are, your settings, the display, help, and signing out
 * ---------------------------------------------------------------------------------------------------------------- */

function AccountMenu({ variant, onBefore, touch = false }: { variant: 'row' | 'rail'; onBefore?: () => void; touch?: boolean }) {
  const { context, navigate, lockWorkspace, openLogin, logout } = useApp()
  const { displayName, roleLine, isSession, signedInAs } = useAccount()
  const go = (key: string) => { onBefore?.(); navigate(key) }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === 'rail' ? (
          <button type="button" data-tour="account" aria-label={`Your account: ${displayName}`} className="grid size-11 place-items-center rounded-lg transition-colors hover:bg-[var(--nav-hover)] data-[state=open]:bg-[var(--nav-hover)]">
            <Avatar name={displayName} size="sm" className="bg-ink text-canvas" />
          </button>
        ) : (
          <button type="button" data-tour="account" aria-label={`Your account: ${displayName}`} className={cn('flex w-full items-center gap-3 rounded-lg px-1.5 text-left transition-colors hover:bg-[var(--nav-hover)] data-[state=open]:bg-[var(--nav-hover)]', touch ? 'min-h-14' : 'min-h-12')}>
            <Avatar name={displayName} size="sm" className="bg-ink text-canvas" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ui font-semibold leading-tight text-ink">{displayName}</span>
              <span className="block truncate text-meta leading-tight text-ink-3">{isSession ? roleLine : 'Not signed in'}</span>
            </span>
            <ChevronsUpDown size={15} className="mr-1 shrink-0 text-ink-3" aria-hidden="true" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side={variant === 'rail' ? 'right' : 'top'} align={variant === 'rail' ? 'end' : 'start'} sideOffset={variant === 'rail' ? 12 : 6} className="muted-scroll max-h-[var(--radix-dropdown-menu-content-available-height)] w-[min(17.5rem,calc(100vw-1.5rem))] overflow-y-auto">
        <div className="px-2.5 pb-2 pt-1.5">
          <div className="truncate text-ui font-semibold text-ink">{displayName}</div>
          <div className="mt-0.5 text-meta leading-snug text-ink-3">{isSession ? `${roleLine}. Signed in as ${signedInAs}` : 'Not signed in. Anyone using this computer can open SANTRA.'}</div>
        </div>
        <DropdownMenuSeparator />
        {context?.canManageUsers && <DropdownMenuItem onSelect={() => go('users')}><Users size={17} className="text-ink-3" />Users and access</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => go('org-settings')}><Settings size={17} className="text-ink-3" />Organization settings</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DisplayChoices />
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => { onBefore?.(); startGuidedTour() }}><Compass size={17} className="text-ink-3" />Show me around</DropdownMenuItem>
        {canViewNavItem(navByKey['support-tickets'], context) && <DropdownMenuItem onSelect={() => go('support-tickets')}><LifeBuoy size={17} className="text-ink-3" />Help and support</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => { onBefore?.(); lockWorkspace() }}><EyeOff size={17} className="text-ink-3" />Hide screen</DropdownMenuItem>
        {isSession ? (
          <DropdownMenuItem onSelect={() => { void logout() }}><LogOut size={17} className="text-ink-3" />Sign out</DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => { onBefore?.(); openLogin() }}><LogIn size={17} className="text-ink-3" />Sign in</DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <p className="px-2.5 pb-1.5 pt-1 text-micro leading-snug text-ink-3">SANTRA {APP_VERSION}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * Folded: a column of icons, each workspace a flyout
 * ---------------------------------------------------------------------------------------------------------------- */

/** A tooltip beside the folded menu. Held back while the button's own flyout is open. */
function RailTip({ title, text, children, hold = false }: { title: string; text?: string; children: ReactNode; hold?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <TooltipPrimitive.Root open={open && !hold} onOpenChange={setOpen} delayDuration={300}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side="right" sideOffset={12} collisionPadding={8} className="z-[140] max-w-[16rem] rounded-md bg-ink px-2.5 py-1.5 text-canvas shadow-pop data-[state=delayed-open]:animate-fade-in data-[state=instant-open]:animate-fade-in">
          <span className="block text-label font-semibold leading-snug">{title}</span>
          {text && <span className="block text-meta leading-snug opacity-80">{text}</span>}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

/** Up and down arrows (and Home, End) move between the pages of a flyout. */
function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-nav-row]'))
  if (!rows.length) return
  event.preventDefault()
  const at = rows.indexOf(document.activeElement as HTMLElement)
  const last = rows.length - 1
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? last
      : event.key === 'ArrowDown' ? (at < 0 || at >= last ? 0 : at + 1)
        : (at <= 0 ? last : at - 1)
  rows[next].focus()
}

const railButton = 'relative grid size-11 place-items-center rounded-lg transition-colors duration-100'

function RailWorkspace({ view, current, open, onOpenChange, list }: { view: WorkspaceView; current: boolean; open: boolean; onOpenChange: (open: boolean) => void; list: ListControl }) {
  const Icon = view.icon
  const contentRef = useRef<HTMLDivElement>(null)
  return (
    <li>
      <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <RailTip title={view.label} hold={open}>
          <PopoverPrimitive.Trigger asChild>
            <button
              type="button"
              aria-label={`${view.label} pages`}
              aria-current={current ? 'true' : undefined}
              className={cn(railButton, current ? 'bg-ink text-canvas' : open ? 'bg-[var(--nav-hover)] text-ink' : 'text-ink-2 hover:bg-[var(--nav-hover)] hover:text-ink')}
            >
              <Icon size={20} strokeWidth={current ? 2.1 : 1.8} aria-hidden="true" />
            </button>
          </PopoverPrimitive.Trigger>
        </RailTip>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            ref={contentRef}
            side="right"
            align="start"
            sideOffset={12}
            collisionPadding={10}
            aria-label={`${view.label} pages`}
            onKeyDown={moveBetweenRows}
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              const box = contentRef.current
              ;(box?.querySelector<HTMLElement>('[data-active="true"]') ?? box?.querySelector<HTMLElement>('[data-nav-row]'))?.focus({ preventScroll: true })
              keepActiveRowInView(box?.querySelector<HTMLElement>('[data-flyout-list]') ?? null)
            }}
            className="z-[120] flex max-h-[min(40rem,var(--radix-popover-content-available-height))] w-64 flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-pop outline-none [--nav-hover:var(--surface-3)] data-[state=open]:animate-scale-in"
          >
            <div className="shrink-0 px-4 pb-1 pt-3.5 font-display text-lead font-bold leading-tight text-ink">{view.label}</div>
            <div data-flyout-list="" className="muted-scroll min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 pt-1">
              <WorkspacePages view={view} list={list} prefix="flyout" inset={false} labels={view.sections.length > 1 && view.count > SECTION_LABELS_ABOVE} />
            </div>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </li>
  )
}

/** The round handle on the menu's edge: fold it to a column of icons, or bring it back. */
function FoldHandle({ folded, onToggle }: { folded: boolean; onToggle: () => void }) {
  const label = folded ? 'Show the full menu' : 'Fold the menu'
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-expanded={!folded}
      title={label}
      className="absolute -right-3 top-[1.125rem] z-10 grid size-6 place-items-center rounded-full border border-line bg-surface text-ink-3 shadow-xs transition-colors hover:border-line-strong hover:text-ink"
    >
      {folded ? <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" /> : <ChevronLeft size={14} strokeWidth={2.2} aria-hidden="true" />}
    </button>
  )
}

const asideClass = 'fixed inset-y-0 left-0 z-40 flex w-[var(--sidebar-w)] flex-col border-r border-nav-line bg-nav text-ink'

function Rail({ views, currentId, list, onToggle, onOpenNotifications }: { views: WorkspaceView[]; currentId: string; list: ListControl; onToggle: () => void; onOpenNotifications: () => void }) {
  const { openCommandPalette, warmCommandPalette, openAI } = useApp()
  const unread = useUnreadNotifications()
  const [flyoutId, setFlyoutId] = useState<string | null>(null)
  const pick: ListControl = { ...list, onSelect: (key) => { setFlyoutId(null); list.onSelect(key) } }
  return (
    <aside aria-label="Primary navigation" className={cn(asideClass, 'items-center')}>
      <FoldHandle folded onToggle={onToggle} />
      <div className="flex shrink-0 flex-col items-center gap-1 pb-2 pt-2.5">
        <RailTip title="Dashboard">
          <button type="button" data-tour="project" onClick={() => list.onSelect('dashboard')} onPointerEnter={() => list.onWarm('dashboard')} onFocus={() => list.onWarm('dashboard')} aria-label="SANTRAVA, open the dashboard" className={cn(railButton, 'hover:bg-[var(--nav-hover)]')}>
            <ShieldMark size={30} />
          </button>
        </RailTip>
        <RailTip title="Search" text="Ctrl K">
          <button type="button" data-tour="search" aria-label="Search pages and records" onClick={() => openCommandPalette('')} onPointerEnter={warmCommandPalette} onFocus={warmCommandPalette} className={cn(railButton, 'text-ink-2 hover:bg-[var(--nav-hover)] hover:text-ink')}>
            <Search size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </RailTip>
        <QuickCreateMenu variant="rail" />
      </div>
      <nav aria-label="Workspaces" className="no-scrollbar min-h-0 w-full flex-1 overflow-y-auto border-t border-nav-line py-2">
        <ul data-tour="workspaces" className="flex flex-col items-center gap-1">
          {views.map((view) => (
            <RailWorkspace key={view.id} view={view} current={view.id === currentId} open={flyoutId === view.id} onOpenChange={(open) => setFlyoutId(open ? view.id : null)} list={pick} />
          ))}
        </ul>
      </nav>
      <div className="flex shrink-0 flex-col items-center gap-1 border-t border-nav-line pb-2.5 pt-2">
        <RailTip title="Ask Biggie" text="The site safety assistant">
          <button type="button" data-tour="biggie" aria-label="Ask Biggie" onClick={() => openAI()} className={cn(railButton, 'text-ink-2 hover:bg-[var(--nav-hover)] hover:text-ink')}>
            <Bot size={20} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </RailTip>
        <RailTip title="Notifications" text={unread ? `${unread} new` : undefined}>
          <button type="button" data-tour="notifications" aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} onClick={onOpenNotifications} className={cn(railButton, 'text-ink-2 hover:bg-[var(--nav-hover)] hover:text-ink')}>
            <Bell size={20} strokeWidth={1.8} aria-hidden="true" />
            <UnreadCount count={unread} className="absolute right-0.5 top-0.5" />
          </button>
        </RailTip>
        <AccountMenu variant="rail" />
      </div>
    </aside>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * The foot of the open menu and of the drawer
 * ---------------------------------------------------------------------------------------------------------------- */

function Foot({ onOpenNotifications, onBefore, touch = false }: { onOpenNotifications?: () => void; onBefore?: () => void; touch?: boolean }) {
  const { openAI } = useApp()
  const unread = useUnreadNotifications()
  return (
    <div className={cn('shrink-0 border-t border-nav-line px-3 pt-2', touch ? 'pb-[max(0.5rem,env(safe-area-inset-bottom))]' : 'pb-2.5')}>
      <FootRow tour="biggie" touch={touch} icon={<Bot size={19} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />} label="Ask Biggie" onClick={() => { onBefore?.(); openAI() }} />
      {onOpenNotifications && (
        <FootRow
          tour="notifications"
          touch={touch}
          icon={<Bell size={19} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />}
          label={unread ? `Notifications, ${unread} new` : 'Notifications'}
          onClick={() => { onBefore?.(); onOpenNotifications() }}
          trailing={<UnreadCount count={unread} />}
        />
      )}
      <div className="mt-1 border-t border-nav-line pt-1.5">
        <AccountMenu variant="row" onBefore={onBefore} touch={touch} />
      </div>
      {/* The founder's credit, kept where everyone can see it. */}
      <p className="px-1.5 pt-1.5 text-micro leading-snug text-ink-3">Founded and envisioned by Logesh{'\u00a0'}Kannan</p>
    </div>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * Phones and tablets: the drawer
 * ---------------------------------------------------------------------------------------------------------------- */

function MobileDrawer({ open, onClose, views, openId, currentId, onToggle, list }: {
  open: boolean
  onClose: () => void
  views: WorkspaceView[]
  openId: string | null
  currentId: string
  onToggle: (id: string) => void
  list: ListControl
}) {
  const asideRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const pages = useScrollEdges()

  // The drawer behaves like a dialog: focus moves in, the page behind stays still, and focus goes back on closing.
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus({ preventScroll: true })
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => { if (open) keepMenuInView(pages.node) }, [open, openId, pages.node])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) return
    // Keys pressed inside a menu opened from the drawer belong to that menu.
    if (!(event.target instanceof Node) || !asideRef.current?.contains(event.target)) return
    if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose(); return }
    if (event.key !== 'Tab') return
    const focusable = Array.from(asideRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')).filter((node) => node.offsetParent !== null)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }

  return (
    <>
      {/* Biggie looks for this button to know the page is covered. */}
      {open && <button type="button" tabIndex={-1} aria-label="Close navigation" className="fixed inset-0 z-[60] bg-scrim" onClick={onClose} />}
      <aside
        ref={asideRef}
        id="mobile-menu"
        aria-label="Primary navigation"
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        inert={!open}
        onKeyDown={onKeyDown}
        className={cn(
          'fixed inset-y-0 left-0 z-[70] flex w-[min(21rem,calc(100vw-2.5rem))] flex-col bg-nav text-ink shadow-pop duration-200 ease-out motion-reduce:transition-none',
          // Shown at once on opening (so focus can move in); on closing it stays visible until it has slid away.
          open ? 'visible translate-x-0 transition-transform' : 'invisible -translate-x-full transition-[transform,visibility]',
        )}
      >
        <div className="flex shrink-0 items-center gap-1 pb-1 pl-2.5 pr-2 pt-[max(0.625rem,env(safe-area-inset-top))]">
          <ProjectSwitcher className="flex-1" />
          <IconButton ref={closeRef} label="Close the menu" onClick={onClose} className="hover:bg-[var(--nav-hover)]">
            <X size={20} aria-hidden="true" />
          </IconButton>
        </div>
        <div className={cn('flex shrink-0 border-b px-3 pb-2.5 pt-1.5 transition-colors', pages.above ? 'border-nav-line' : 'border-transparent')}>
          <SearchButton touch onBefore={onClose} />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <nav ref={pages.ref} aria-label="Pages" className="muted-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-0.5">
            <WorkspaceList views={views} openId={openId} currentId={currentId} onToggle={onToggle} list={list} prefix="drawer" touch />
          </nav>
          <MoreBelow show={pages.below} />
        </div>
        <Foot onBefore={onClose} touch />
      </aside>
    </>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * The side menu
 * ---------------------------------------------------------------------------------------------------------------- */

export interface SidebarProps {
  mobileOpen: boolean
  onCloseMobile: () => void
  collapsed: boolean
  onToggleCollapsed: () => void
  desktop: boolean
  onOpenNotifications: () => void
}

export function Sidebar({ mobileOpen, onCloseMobile, collapsed, onToggleCollapsed, desktop, onOpenNotifications }: SidebarProps) {
  const { activeNav, context, navigate, warmPage } = useApp()
  const views = useMemo(() => workspaceViews(context), [context])
  const currentId = workspaceIdForNavKey(activeNav)
  // The open workspace: the current page's, until another is opened (or this one closed). Opening a page resets it.
  const [picked, setPicked] = useState<{ forNav: string; id: string | null } | null>(null)
  const openId = picked && picked.forNav === activeNav ? picked.id : currentId
  const toggle = (id: string) => setPicked({ forNav: activeNav, id: openId === id ? null : id })
  const list: ListControl = { activeNav, onSelect: navigate, onWarm: warmPage }

  const pages = useScrollEdges()
  // Keep the current page's row in view (after a reload or a search), or the workspace that was just opened.
  useEffect(() => { keepMenuInView(pages.node) }, [pages.node, activeNav, openId, collapsed])

  if (!views.length) return null

  if (!desktop) {
    return <MobileDrawer open={mobileOpen} onClose={() => { setPicked(null); onCloseMobile() }} views={views} openId={openId} currentId={currentId} onToggle={toggle} list={list} />
  }

  if (collapsed) {
    return <Rail views={views} currentId={currentId} list={list} onToggle={onToggleCollapsed} onOpenNotifications={onOpenNotifications} />
  }

  return (
    <aside aria-label="Primary navigation" className={asideClass}>
      <FoldHandle folded={false} onToggle={() => { setPicked(null); onToggleCollapsed() }} />
      <div className="shrink-0 px-2.5 pb-1 pt-2.5">
        <ProjectSwitcher className="w-full" />
      </div>
      <div className={cn('flex shrink-0 items-center gap-1.5 border-b px-3 pb-2.5 pt-1.5 transition-colors', pages.above ? 'border-nav-line' : 'border-transparent')}>
        <SearchButton />
        <QuickCreateMenu variant="side" />
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <nav ref={pages.ref} aria-label="Pages" className="muted-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-0.5">
          <WorkspaceList views={views} openId={openId} currentId={currentId} onToggle={toggle} list={list} prefix="side" />
        </nav>
        <MoreBelow show={pages.below} />
      </div>
      <Foot onOpenNotifications={onOpenNotifications} />
    </aside>
  )
}
