import { useMemo, useState, type CSSProperties } from 'react'
import {
  ChevronDown, EyeOff, LifeBuoy, LogIn, LogOut, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings, Star, Sun, X,
} from 'lucide-react'
import { Compass } from 'lucide-react'
import { useTheme } from '../../lib/theme'
import { useApp } from '../../lib/app-context'
import { startGuidedTour } from '../../lib/tour'
import { canViewNavItem, navByKey, navGroups, visibleNavItems, type NavItem } from '../../lib/navigation'
import { cn, roleLabel } from '../../lib/utils'
import { Avatar } from '../ui/states'
import { BrandLockup, ShieldMark } from '../brand/Logo'
import { Tooltip } from '../ui/controls'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/menu'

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

function NavButton({ item, collapsed, active, onSelect, trailing, compact = false }: { item: NavItem; collapsed: boolean; active: boolean; onSelect: () => void; trailing?: React.ReactNode; compact?: boolean }) {
  const Icon = item.icon
  const button = (
    <button type="button" onClick={onSelect} data-active={active} aria-current={active ? 'page' : undefined} className={cn('sidebar-item group', collapsed && 'justify-center px-0', compact && 'min-h-8 py-1 text-[12px]')}>
      <Icon size={compact ? 15 : 16.5} strokeWidth={active ? 2.1 : 1.8} className={cn('shrink-0', active ? 'text-[#A9CCF7]' : 'text-[#8A98B0] group-hover:text-[#E9E8F8]')} />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
    </button>
  )
  const withTrailing = !collapsed && trailing ? (
    <div className="group/row relative">
      {button}
      <div className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100">{trailing}</div>
    </div>
  ) : button
  if (collapsed) {
    return <Tooltip content={item.label} side="right" align="center"><div>{withTrailing}</div></Tooltip>
  }
  return withTrailing
}

export function Sidebar({ mobileOpen, onCloseMobile, collapsed, onToggleCollapsed }: { mobileOpen: boolean; onCloseMobile: () => void; collapsed: boolean; onToggleCollapsed: () => void }) {
  const { activeNav, navigate, context, recentNav, lockWorkspace, openCommandPalette, openLogin, logout } = useApp()
  const { theme, setTheme } = useTheme()
  const [favourites, setFavourites] = useState<string[]>(() => readList(FAV_KEY, ['dashboard', 'permits', 'gate-dashboard']))
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(() => readList(GROUPS_KEY, []))
  const width = collapsed ? 78 : 272
  const roleText = context?.roleLabel ?? roleLabel(context?.role ?? 'org_admin')
  const departmentText = context?.departmentLabel ?? ''
  const isSession = context?.authMode === 'session'
  // Without a sign-in the server acts as a built-in local account; show its role, never the account id.
  const displayName = isSession ? (context?.user?.name ?? context?.name ?? 'Workspace user') : (context?.role === 'org_admin' || !context?.role ? 'Local admin' : `Local ${roleText}`)
  const visibleItems = useMemo(() => visibleNavItems(context), [context])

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
  const favouriteItems = useMemo(
    () => favourites.map((key) => navByKey[key]).filter((item): item is NavItem => Boolean(item) && canViewNavItem(item, context)),
    [favourites, context],
  )
  const recentItems = useMemo(
    () => recentNav.map((key) => navByKey[key]).filter((item): item is NavItem => Boolean(item) && canViewNavItem(item, context)).slice(0, 4),
    [recentNav, context],
  )

  return (
    <>
      {mobileOpen && <button type="button" aria-label="Close navigation" className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] lg:hidden" onClick={onCloseMobile} />}
      <aside
        className={cn('fixed inset-y-0 left-0 z-50 flex flex-col border-r border-[#1A2536] bg-sidebar text-[#F7F9FC] transition-[width,transform] duration-300 ease-[cubic-bezier(.2,.7,.2,1)] lg:translate-x-0', mobileOpen ? 'translate-x-0 shadow-[20px_0_60px_-20px_rgba(0,0,0,.8)]' : '-translate-x-full')}
        style={{ width, backgroundImage: 'radial-gradient(120% 50% at 0% 0%, rgba(141,185,240,.16), transparent 55%), radial-gradient(90% 40% at 100% 100%, rgba(245,182,158,.1), transparent 60%), linear-gradient(180deg, #141c30 0%, #0f1627 100%)' }}
        aria-label="Primary navigation"
      >
        <div className={cn('flex h-16 shrink-0 items-center border-b border-[#1A2536] px-4', collapsed ? 'justify-center px-2' : 'justify-between')}>
          <button type="button" onClick={() => go('dashboard')} className="flex items-center rounded-lg text-left focus-visible:outline-gold" aria-label="SENTRAVA home">
            {collapsed ? <ShieldMark size={34} animated /> : <BrandLockup light size={33} subtitle />}
          </button>
          {!collapsed && (
            <div className="flex items-center gap-1">
              <button type="button" className="grid size-8 place-items-center rounded-lg text-[#7D8BA0] hover:bg-white/[0.06] hover:text-white lg:hidden" onClick={onCloseMobile} aria-label="Close navigation"><X size={17} /></button>
              <button type="button" className="hidden size-8 place-items-center rounded-lg text-[#7D8BA0] hover:bg-white/[0.06] hover:text-white lg:grid" onClick={onToggleCollapsed} aria-label="Collapse sidebar"><PanelLeftClose size={17} /></button>
            </div>
          )}
          {collapsed && (
            <button type="button" className="absolute -right-3 top-[22px] hidden size-6 place-items-center rounded-full border border-[#2A3749] bg-[#111927] text-[#93A0B4] shadow-md hover:text-white lg:grid" onClick={onToggleCollapsed} aria-label="Expand sidebar"><PanelLeftOpen size={13} /></button>
          )}
        </div>

        {!collapsed && (
          <div className="px-3 pb-1 pt-3">
            <button type="button" data-tour="sidebar-search" onClick={() => { onCloseMobile(); openCommandPalette('') }} className="flex h-9 w-full items-center gap-2 rounded-[0.65rem] border border-[#253247] bg-white/[0.035] px-2.5 text-[12px] text-[#8795AA] transition-colors hover:border-[#3A4A63] hover:text-[#DCE4EF]">
              <Search size={14} />
              <span className="flex-1 text-left">Search or jump to…</span>
              <kbd className="inline-flex h-5 items-center gap-0.5 rounded-md border border-[#2A3749] bg-[#0D1522] px-1.5 font-mono text-[9.5px] text-[#8795AA]">Ctrl K</kbd>
            </button>
          </div>
        )}
        {collapsed && (
          <div className="flex justify-center pt-3">
            <Tooltip content="Search or jump to (Ctrl K)" side="right"><button type="button" data-tour="sidebar-search" onClick={() => openCommandPalette('')} className="grid size-9 place-items-center rounded-xl text-[#8795AA] hover:bg-white/[0.06] hover:text-white" aria-label="Search or jump to"><Search size={17} /></button></Tooltip>
          </div>
        )}

        <nav className="muted-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-2">
          {!collapsed && favouriteItems.length > 0 && (
            <div className="mb-3">
              <div className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-1 text-[9.5px] font-extrabold uppercase tracking-[0.17em] text-[#7E8CA6]"><Star size={10} className="fill-[#F5B69E] text-[#F5B69E]" />Favourites</div>
              <div className="space-y-0.5">
                {favouriteItems.map((item) => <NavButton key={item.key} item={item} collapsed={false} active={activeNav === item.key} onSelect={() => go(item.key)} compact trailing={<button type="button" aria-label={`Remove ${item.label} from favourites`} onClick={() => toggleFavourite(item.key)} className="grid size-6 place-items-center rounded-md text-[#F5B69E] hover:bg-white/10"><Star size={12} className="fill-current" /></button>} />)}
              </div>
            </div>
          )}
          {!collapsed && recentItems.length > 0 && (
            <div className="mb-3 border-t border-[#182233] pt-3">
              <div className="px-2.5 pb-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.17em] text-[#63718A]">Recently visited</div>
              <div className="space-y-0.5">
                {recentItems.map((item) => <NavButton key={item.key} item={item} collapsed={false} active={activeNav === item.key} onSelect={() => go(item.key)} compact />)}
              </div>
            </div>
          )}
          {collapsed && favouriteItems.length > 0 && (
            <div className="mb-2 flex flex-col items-center gap-1 border-b border-[#182233] pb-2">
              {favouriteItems.map((item) => <NavButton key={item.key} item={item} collapsed active={activeNav === item.key} onSelect={() => go(item.key)} />)}
            </div>
          )}
          {navGroups.map((group, groupIndex) => {
            const items = visibleItems.filter((item) => item.group === group.id)
            if (!items.length) return null
            const isCollapsed = collapsedGroups.includes(group.id)
            return (
              <div key={group.id} className={cn(groupIndex > 0 && 'mt-1 border-t border-[#162031] pt-2')}>
                {!collapsed ? (
                  <button type="button" onClick={() => toggleGroup(group.id)} className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.17em] text-[#66748D] transition-colors hover:text-[#AEBBCC]" aria-expanded={!isCollapsed}>
                    <span>{group.label}</span>
                    <ChevronDown size={12} className={cn('transition-transform', isCollapsed && '-rotate-90')} />
                  </button>
                ) : <div className="mx-auto mb-1.5 h-px w-6 bg-[#1D293B]" />}
                {(!isCollapsed || collapsed) && (
                  <div className="space-y-0.5">
                    {items.map((item) => (
                      <NavButton key={item.key} item={item} collapsed={collapsed} active={activeNav === item.key} onSelect={() => go(item.key)}
                        trailing={<button type="button" aria-label={favourites.includes(item.key) ? `Remove ${item.label} from favourites` : `Add ${item.label} to favourites`} onClick={(event) => { event.stopPropagation(); toggleFavourite(item.key) }} className={cn('grid size-6 place-items-center rounded-md hover:bg-white/10', favourites.includes(item.key) ? 'text-[#F5B69E]' : 'text-[#8A98B0]')}><Star size={12} className={favourites.includes(item.key) ? 'fill-current' : ''} /></button>}
                      />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        <div className="shrink-0 border-t border-[#1A2536] p-2.5">
          {!collapsed && (
            <div className="mb-2 flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-2">
              <span className="flex items-center gap-1.5 text-[10px] font-semibold text-[#8D9AB0]"><span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[#34C596] opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-[#34C596]" /></span>{isSession ? 'Signed in · live' : 'Not signed in · this computer'}</span>
              <span className="font-mono text-[9px] text-[#63718A]">v2.0</span>
            </div>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn('flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-white/[0.055] focus-visible:outline-gold', collapsed && 'justify-center')} aria-label="Account menu">
                <Avatar name={displayName} size="sm" />
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-bold text-[#F1F5FB]">{displayName}</span>
                      <span className="block truncate text-[10px] text-[#7F8DA3]">{roleText}{departmentText ? ` · ${departmentText}` : ''}</span>
                    </span>
                    <ChevronDown size={14} className="text-[#66748D]" />
                  </>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-[252px]">
              <div className="px-2.5 pb-2 pt-1.5">
                <div className="truncate text-[12.5px] font-bold text-ink">{displayName}</div>
                <div className="truncate text-[10.5px] text-ink-3">{roleText}{departmentText ? ` · ${departmentText}` : ''}</div>
                <div className="mt-0.5 truncate text-[10.5px] text-ink-3">{isSession ? `Signed in as ${context?.user?.email || context?.user?.username || displayName}` : 'Not signed in · working on this computer'}</div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Appearance</DropdownMenuLabel>
              {([['dark', Moon, 'Obsidian dark'], ['light', Sun, 'Daylight light'], ['system', Monitor, 'System preference']] as const).map(([value, Icon, label]) => (
                <DropdownMenuItem key={value} onSelect={() => setTheme(value)} className={cn(theme === value && 'bg-gold-soft text-ink')}><Icon size={14} className={theme === value ? 'text-gold' : ''} />{label}{theme === value && <span className="ml-auto size-1.5 rounded-full bg-gold-bright" />}</DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => go('departments')}><Star size={14} />Department dashboards</DropdownMenuItem>
              {context?.canManageUsers && <DropdownMenuItem onSelect={() => go('users')}><Settings size={14} />Users &amp; access</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => go('org-settings')}><Settings size={14} />Workspace settings</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { onCloseMobile(); startGuidedTour() }}><Compass size={14} />Show me around</DropdownMenuItem>
              {canViewNavItem(navByKey['support-tickets'], context) && <DropdownMenuItem onSelect={() => go('support-tickets')}><LifeBuoy size={14} />Help &amp; support</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={lockWorkspace}><EyeOff size={14} />Hide screen</DropdownMenuItem>
              {isSession ? (
                <DropdownMenuItem onSelect={() => { void logout() }}><LogOut size={14} />Sign out</DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={openLogin}><LogIn size={14} />Sign in</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  )
}

export const sidebarWidthStyle = (collapsed: boolean) => ({ '--sidebar-w': collapsed ? '78px' : '272px' }) as CSSProperties
