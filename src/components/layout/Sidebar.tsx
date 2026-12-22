import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronsUpDown, Compass, EyeOff, LifeBuoy, LogIn, LogOut, PanelLeftClose, PanelLeftOpen, Search, Settings, Star, Users, X } from 'lucide-react'
import { useApp } from '../../lib/app-context'
import { startGuidedTour } from '../../lib/tour'
import { canViewNavItem, navByKey, navGroups, visibleNavItems, type NavItem } from '../../lib/navigation'
import { cn, roleLabel } from '../../lib/utils'
import { Avatar } from '../ui/states'
import { BrandLockup, ShieldMark } from '../brand/Logo'
import { Tooltip } from '../ui/controls'
import { IconButton, Kbd } from '../ui/primitives'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/menu'

const FAV_KEY = 'sentrava.favourites'
const GROUPS_KEY = 'sentrava.collapsedGroups'

function readList(key: string, fallback: string[]): string[] {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : fallback
  } catch { return fallback }
}

/** One page in the menu. Folded to icons it shows only the icon, with the name as a tooltip. */
function NavRow({ item, collapsed, active, onSelect, onWarm, star }: { item: NavItem; collapsed: boolean; active: boolean; onSelect: () => void; onWarm: () => void; star?: ReactNode }) {
  const Icon = item.icon
  const button = (
    <button
      type="button"
      onClick={onSelect}
      onPointerEnter={onWarm}
      onPointerDown={onWarm}
      onFocus={onWarm}
      data-active={active}
      data-nav-key={item.key}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={cn('sidebar-item group', collapsed ? 'justify-center px-0' : star && 'pr-10')}
    >
      <Icon size={18} strokeWidth={active ? 2.1 : 1.8} className={cn('shrink-0', active ? 'text-ink' : 'text-ink-3 group-hover:text-ink-2')} aria-hidden="true" />
      {!collapsed && <span className="min-w-0 flex-1 break-words">{item.label}</span>}
    </button>
  )
  if (collapsed) return <Tooltip content={item.label} side="right">{button}</Tooltip>
  if (!star) return button
  return <div className="group/row relative">{button}{star}</div>
}

/** The star at the end of a row. A mouse shows it when the row is pointed at; a touch screen always shows it. */
function FavouriteStar({ item, on, onToggle }: { item: NavItem; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? `Remove ${item.label} from favourites` : `Add ${item.label} to favourites`}
      title={on ? 'Remove from favourites' : 'Add to favourites'}
      onClick={onToggle}
      className="absolute right-0 top-0 grid size-10 place-items-center rounded-lg text-ink-3 opacity-0 transition-opacity hover:text-ink focus-visible:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100"
    >
      <Star size={15} className={on ? 'fill-current' : undefined} aria-hidden="true" />
    </button>
  )
}

export function Sidebar({ mobileOpen, onCloseMobile, collapsed, onToggleCollapsed, desktop }: { mobileOpen: boolean; onCloseMobile: () => void; collapsed: boolean; onToggleCollapsed: () => void; desktop: boolean }) {
  const { activeNav, navigate, context, lockWorkspace, openCommandPalette, openLogin, logout, warmPage, warmCommandPalette } = useApp()
  const [favourites, setFavourites] = useState<string[]>(() => readList(FAV_KEY, ['dashboard', 'permits', 'gate-dashboard']))
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(() => readList(GROUPS_KEY, []))
  const asideRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const navRef = useRef<HTMLElement>(null)

  const roleText = context?.roleLabel ?? roleLabel(context?.role ?? 'org_admin')
  const departmentText = context?.departmentLabel ?? ''
  const isSession = context?.authMode === 'session'
  // Without a sign-in the server acts as a built-in local account; show its role, never the account id.
  const displayName = isSession ? (context?.user?.name ?? context?.name ?? 'Workspace user') : (context?.role === 'org_admin' || !context?.role ? 'Local admin' : `Local ${roleText}`)
  const roleLine = departmentText && departmentText !== roleText ? `${roleText}, ${departmentText}` : roleText
  // The pages this role may open, under the menu's headings.
  const groups = useMemo(() => {
    const visible = visibleNavItems(context)
    return navGroups.map((group) => ({ ...group, items: visible.filter((item) => item.group === group.id) })).filter((group) => group.items.length > 0)
  }, [context])
  const favouriteItems = useMemo(
    () => favourites.map((key) => navByKey[key]).filter((item): item is NavItem => Boolean(item) && canViewNavItem(item, context)),
    [favourites, context],
  )
  // On a phone the menu is a drawer over the page; closed, it must not be reachable with the keyboard.
  const drawer = !desktop
  const hiddenDrawer = drawer && !mobileOpen

  const toggleFavourite = (key: string) => {
    setFavourites((current) => {
      const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
      try { window.localStorage.setItem(FAV_KEY, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }
  const toggleGroup = (id: string) => {
    setCollapsedGroups((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
      try { window.localStorage.setItem(GROUPS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }
  const go = (key: string) => { navigate(key); onCloseMobile() }

  // Keep the current page's row in view (after a reload, or when the page was opened from search).
  useEffect(() => {
    if (hiddenDrawer) return
    const rows = navRef.current?.querySelectorAll<HTMLElement>('[data-active="true"]')
    const row = rows?.[rows.length - 1]
    const box = navRef.current
    if (!row || !box) return
    // Scroll only the page list itself (scrollIntoView could also shift the whole menu under the search box).
    const rowBox = row.getBoundingClientRect()
    const listBox = box.getBoundingClientRect()
    if (rowBox.top < listBox.top) box.scrollTop -= listBox.top - rowBox.top + 8
    else if (rowBox.bottom > listBox.bottom) box.scrollTop += rowBox.bottom - listBox.bottom + 8
  }, [activeNav, hiddenDrawer, collapsed])

  // The phone drawer behaves like a dialog: focus moves in, and goes back to where it was on closing.
  useEffect(() => {
    if (!drawer || !mobileOpen) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus({ preventScroll: true })
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }) }
  }, [drawer, mobileOpen])

  const onDrawerKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!drawer || !mobileOpen) return
    // Keys pressed inside a menu opened from the drawer belong to that menu.
    if (!(event.target instanceof Node) || !asideRef.current?.contains(event.target)) return
    if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onCloseMobile(); return }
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
      {drawer && mobileOpen && <button type="button" tabIndex={-1} aria-label="Close navigation" className="fixed inset-0 z-40 bg-scrim" onClick={onCloseMobile} />}
      <aside
        ref={asideRef}
        data-theme="dark"
        aria-label="Primary navigation"
        aria-modal={drawer && mobileOpen ? true : undefined}
        role={drawer && mobileOpen ? 'dialog' : undefined}
        inert={hiddenDrawer}
        onKeyDown={onDrawerKeyDown}
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[min(20rem,88vw)] flex-col border-r border-line bg-sidebar text-ink transition-transform duration-200 ease-out motion-reduce:transition-none lg:w-[var(--sidebar-w)] lg:translate-x-0 lg:transition-none',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className={cn('flex h-16 shrink-0 items-center gap-2 border-b border-line', collapsed ? 'justify-center px-2' : 'pl-3 pr-2')}>
          <button type="button" onClick={() => go('dashboard')} onPointerEnter={() => warmPage('dashboard')} className="flex h-11 min-w-0 items-center rounded-lg px-1.5 text-left" aria-label="SENTRAVA, open the dashboard">
            {collapsed ? <ShieldMark size={32} /> : <BrandLockup light size={32} />}
          </button>
          {drawer && <IconButton ref={closeRef} label="Close menu" className="ml-auto" onClick={onCloseMobile}><X size={20} /></IconButton>}
        </div>

        <div className="shrink-0 px-3 pt-3">
          {collapsed ? (
            <Tooltip content="Search (Ctrl K)" side="right">
              <button type="button" data-tour="sidebar-search" onClick={() => openCommandPalette('')} onPointerEnter={warmCommandPalette} onFocus={warmCommandPalette} className="sidebar-item justify-center px-0" aria-label="Search pages and records">
                <Search size={18} aria-hidden="true" />
              </button>
            </Tooltip>
          ) : (
            <button
              type="button"
              data-tour="sidebar-search"
              onClick={() => { onCloseMobile(); openCommandPalette('') }}
              onPointerEnter={warmCommandPalette}
              onFocus={warmCommandPalette}
              className="flex h-10 w-full items-center gap-2.5 rounded-lg border border-line-strong bg-surface px-3 text-left text-ui text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            >
              <Search size={17} className="shrink-0 text-ink-3" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Search pages and records</span>
              <span className="hidden shrink-0 lg:inline-flex"><Kbd>Ctrl K</Kbd></span>
            </button>
          )}
        </div>

        {/* px-3 here is the lane line's offset: see .sidebar-item in index.css. */}
        <nav ref={navRef} aria-label="Pages" className="muted-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-3">
          {favouriteItems.length > 0 && (
            <div className={cn('mb-2', collapsed && 'border-b border-line pb-2')}>
              {!collapsed && <div className="flex min-h-9 items-center px-2.5 text-meta font-semibold text-ink-3">Favourites</div>}
              <ul className="space-y-0.5">
                {favouriteItems.map((item) => (
                  <li key={item.key}>
                    <NavRow item={item} collapsed={collapsed} active={activeNav === item.key} onSelect={() => go(item.key)} onWarm={() => warmPage(item.key)}
                      star={<FavouriteStar item={item} on onToggle={() => toggleFavourite(item.key)} />} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {groups.map(({ items, ...group }, groupIndex) => {
            const folded = collapsedGroups.includes(group.id)
            const holdsCurrent = items.some((item) => item.key === activeNav)
            const listId = `nav-group-${group.id}`
            return (
              <div key={group.id} className="mt-1 first:mt-0">
                {collapsed ? (groupIndex > 0 && <div className="mx-auto my-2 h-px w-6 bg-line" aria-hidden="true" />) : (
                  // A folded group that holds the page you are on carries the lane line itself.
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={!folded}
                    aria-controls={listId}
                    data-active={folded && holdsCurrent}
                    className={cn(folded && holdsCurrent ? 'sidebar-item' : 'flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-ink-3 transition-colors hover:text-ink', 'justify-between text-meta font-semibold')}
                  >
                    <span className="min-w-0 truncate">{group.label}</span>
                    <ChevronDown size={15} className={cn('shrink-0 transition-transform', folded && '-rotate-90')} aria-hidden="true" />
                  </button>
                )}
                {(!folded || collapsed) && (
                  <ul id={listId} className="space-y-0.5">
                    {items.map((item) => (
                      <li key={item.key}>
                        <NavRow item={item} collapsed={collapsed} active={activeNav === item.key} onSelect={() => go(item.key)} onWarm={() => warmPage(item.key)}
                          star={<FavouriteStar item={item} on={favourites.includes(item.key)} onToggle={() => toggleFavourite(item.key)} />} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </nav>

        <div className="shrink-0 space-y-0.5 border-t border-line p-3">
          {desktop && (collapsed ? (
            <Tooltip content="Show the full menu" side="right">
              <button type="button" onClick={onToggleCollapsed} aria-expanded={false} aria-label="Show the full menu" className="sidebar-item justify-center px-0"><PanelLeftOpen size={18} aria-hidden="true" /></button>
            </Tooltip>
          ) : (
            <button type="button" onClick={onToggleCollapsed} aria-expanded className="sidebar-item"><PanelLeftClose size={18} className="shrink-0 text-ink-3" aria-hidden="true" /><span className="min-w-0 flex-1">Fold menu to icons</span></button>
          ))}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn('flex min-h-12 w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-surface data-[state=open]:bg-surface', collapsed && 'justify-center')} aria-label={`Your account: ${displayName}`}>
                <Avatar name={displayName} size="sm" />
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ui font-semibold text-ink">{displayName}</span>
                      <span className="block truncate text-meta text-ink-3">{isSession ? roleLine : 'Not signed in'}</span>
                    </span>
                    <ChevronsUpDown size={16} className="shrink-0 text-ink-3" aria-hidden="true" />
                  </>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-[17.5rem]">
              <div className="px-2.5 pb-2 pt-1.5">
                <div className="truncate text-ui font-semibold text-ink">{displayName}</div>
                <div className="truncate text-meta text-ink-2">{roleLine}</div>
                <div className="mt-1 text-meta leading-snug text-ink-3">{isSession ? `Signed in as ${context?.user?.email || context?.user?.username || displayName}` : 'Not signed in. Anyone using this computer can open SENTRAVA.'}</div>
              </div>
              <DropdownMenuSeparator />
              {context?.canManageUsers && <DropdownMenuItem onSelect={() => go('users')}><Users size={16} className="text-ink-3" />Users and access</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => go('org-settings')}><Settings size={16} className="text-ink-3" />Organization settings</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { onCloseMobile(); startGuidedTour() }}><Compass size={16} className="text-ink-3" />Show me around</DropdownMenuItem>
              {canViewNavItem(navByKey['support-tickets'], context) && <DropdownMenuItem onSelect={() => go('support-tickets')}><LifeBuoy size={16} className="text-ink-3" />Help and support</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={lockWorkspace}><EyeOff size={16} className="text-ink-3" />Hide screen</DropdownMenuItem>
              {isSession ? (
                <DropdownMenuItem onSelect={() => { void logout() }}><LogOut size={16} className="text-ink-3" />Sign out</DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={openLogin}><LogIn size={16} className="text-ink-3" />Sign in</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  )
}
