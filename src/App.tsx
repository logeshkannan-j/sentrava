import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Menu, RefreshCw } from 'lucide-react'
import { AppContext, type AppContextValue, type PendingPrompt } from './lib/app-context'
import { ApiError, authLogout, authMe, getActiveProjectId, getContext, setActiveProjectId, setSessionToken, setUnauthorizedHandler } from './lib/api'
import { canCreateType, canViewNavItem, getNav, knownNavKey, navByKey, quickCreateNavItems, titleLabel, type NavCreateConfig, type NavItem } from './lib/navigation'
import { registerDefinition } from './lib/registers'
import type { AuthMeResponse, LoginResponse, PeriodKey } from './lib/types'
import { cn } from './lib/utils'
import { BrandLockup } from './components/brand/Logo'
import { Sidebar } from './components/layout/Sidebar'
import { MobileTopbar } from './components/layout/Topbar'
import { NotificationsSheet } from './components/layout/Notifications'
import { useAiChat } from './components/ai/use-ai-chat'
import { Button } from './components/ui/primitives'
import { Skeleton, KpiSkeleton, TableSkeleton } from './components/ui/states'
import { useIdle, useLocalStorageState, useMediaQuery } from './lib/hooks'
import { downloadSectionForNavKey } from './lib/downloads'
import { TOUR_START_EVENT, tourSeenHere } from './lib/tour'
import { AWAITING_CHECK, requestWorkerReview } from './lib/worker-review'

// Every page, and everything not needed for the first screen, is loaded only when it is first used.
const loadCommandPalette = () => import('./components/layout/CommandPalette')
const loadGuidedTour = () => import('./components/tour/GuidedTour')
const loadLoginPage = () => import('./pages/LoginPage')
const CommandPalette = lazy(() => loadCommandPalette().then((m) => ({ default: m.CommandPalette })))
const GuidedTour = lazy(() => loadGuidedTour().then((m) => ({ default: m.GuidedTour })))
const LockScreen = lazy(() => import('./components/layout/LockScreen').then((m) => ({ default: m.LockScreen })))
const AiDrawer = lazy(() => import('./components/ai/AiDrawer').then((m) => ({ default: m.AiDrawer })))
const BiggieCompanion = lazy(() => import('./components/ai/BiggieCompanion').then((m) => ({ default: m.BiggieCompanion })))
const RecordFormDialog = lazy(() => import('./components/records/RecordFormDialog').then((m) => ({ default: m.RecordFormDialog })))
const RecordSheetRouter = lazy(() => import('./components/permits/RecordSheetRouter').then((m) => ({ default: m.RecordSheetRouter })))
const LoginPage = lazy(() => loadLoginPage().then((m) => ({ default: m.LoginPage })))

/** One loader for each page, so a page can also be fetched ahead of time (see `warmPage`). */
const pageLoaders = {
  dashboard: () => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  'monthly-report': () => import('./pages/MonthlyReportPage').then((m) => ({ default: m.MonthlyReportPage })),
  departments: () => import('./pages/DepartmentsPage').then((m) => ({ default: m.DepartmentsPage })),
  'command-centre': () => import('./pages/CommandCentrePage').then((m) => ({ default: m.CommandCentrePage })),
  'project-overview': () => import('./pages/ProjectOverviewPage').then((m) => ({ default: m.ProjectOverviewPage })),
  projects: () => import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
  'gate-dashboard': () => import('./pages/GateDashboardPage').then((m) => ({ default: m.GateDashboardPage })),
  'gate-terminal': () => import('./pages/GateTerminalPage').then((m) => ({ default: m.GateTerminalPage })),
  'security-gate': () => import('./pages/SecurityGatePage').then((m) => ({ default: m.SecurityGatePage })),
  'worker-registration': () => import('./pages/WorkerRegistrationPage').then((m) => ({ default: m.WorkerRegistrationPage })),
  'id-cards': () => import('./pages/IdCardsPage').then((m) => ({ default: m.IdCardsPage })),
  ai: () => import('./pages/BiggiePage').then((m) => ({ default: m.BiggiePage })),
  analytics: () => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })),
  reports: () => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
  'predictive-risk': () => import('./pages/PredictiveRiskPage').then((m) => ({ default: m.PredictiveRiskPage })),
  notifications: () => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
  permissions: () => import('./pages/PermissionsPage').then((m) => ({ default: m.PermissionsPage })),
  audit: () => import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })),
  system: () => import('./pages/SystemHealthPage').then((m) => ({ default: m.SystemHealthPage })),
  settings: () => import('./pages/OrgSettingsPage').then((m) => ({ default: m.OrgSettingsPage })),
  whatsapp: () => import('./pages/WhatsAppCentrePage').then((m) => ({ default: m.WhatsAppCentrePage })),
  users: () => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })),
  'staff-directory': () => import('./pages/StaffDirectoryPage').then((m) => ({ default: m.StaffDirectoryPage })),
  'security-team': () => import('./pages/SecurityTeamPage').then((m) => ({ default: m.SecurityTeamPage })),
  'id-card-control': () => import('./pages/IdCardControlPage').then((m) => ({ default: m.IdCardControlPage })),
  'legal-documents': () => import('./pages/LegalDocumentsPage').then((m) => ({ default: m.LegalDocumentsPage })),
  'induction-documents': () => import('./pages/InductionDocumentsPage').then((m) => ({ default: m.InductionDocumentsPage })),
  'permit-checklists': () => import('./pages/PermitChecklistsPage').then((m) => ({ default: m.PermitChecklistsPage })),
  downloads: () => import('./pages/DownloadsPage').then((m) => ({ default: m.DownloadsPage })),
  records: () => import('./pages/RecordWorkspacePage').then((m) => ({ default: m.RecordWorkspacePage })),
}
const DashboardPage = lazy(pageLoaders.dashboard)
const MonthlyReportPage = lazy(pageLoaders['monthly-report'])
const DepartmentsPage = lazy(pageLoaders.departments)
const CommandCentrePage = lazy(pageLoaders['command-centre'])
const ProjectOverviewPage = lazy(pageLoaders['project-overview'])
const ProjectsPage = lazy(pageLoaders.projects)
const GateDashboardPage = lazy(pageLoaders['gate-dashboard'])
const GateTerminalPage = lazy(pageLoaders['gate-terminal'])
const SecurityGatePage = lazy(pageLoaders['security-gate'])
const WorkerRegistrationPage = lazy(pageLoaders['worker-registration'])
const IdCardsPage = lazy(pageLoaders['id-cards'])
const BiggiePage = lazy(pageLoaders.ai)
const AnalyticsPage = lazy(pageLoaders.analytics)
const ReportsPage = lazy(pageLoaders.reports)
const PredictiveRiskPage = lazy(pageLoaders['predictive-risk'])
const NotificationsPage = lazy(pageLoaders.notifications)
const PermissionsPage = lazy(pageLoaders.permissions)
const AuditLogsPage = lazy(pageLoaders.audit)
const SystemHealthPage = lazy(pageLoaders.system)
const OrgSettingsPage = lazy(pageLoaders.settings)
const WhatsAppCentrePage = lazy(pageLoaders.whatsapp)
const UsersPage = lazy(pageLoaders.users)
const StaffDirectoryPage = lazy(pageLoaders['staff-directory'])
const SecurityTeamPage = lazy(pageLoaders['security-team'])
const IdCardControlPage = lazy(pageLoaders['id-card-control'])
const LegalDocumentsPage = lazy(pageLoaders['legal-documents'])
const InductionDocumentsPage = lazy(pageLoaders['induction-documents'])
const PermitChecklistsPage = lazy(pageLoaders['permit-checklists'])
const DownloadsPage = lazy(pageLoaders.downloads)
const RecordWorkspacePage = lazy(pageLoaders.records)

function warmPageCode(key: string) {
  const kind = getNav(key).kind as string
  const load = (pageLoaders as Record<string, (() => Promise<unknown>) | undefined>)[kind]
  if (load) void load().catch(() => undefined)
}

/** Each piece that loads on first use waits on its own, so one arriving never hides another. */
function Later({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>
}

/** Shown while a page's code arrives: the shape of a page, with nothing moving except the soft shimmer. */
function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading the page" className="space-y-6">
      <Skeleton className="h-9 w-64 max-w-full" />
      <KpiSkeleton count={4} />
      <TableSkeleton rows={6} />
    </div>
  )
}

const RELOADED_KEY = 'sentrava.reloadedForUpdate'
function isChunkLoadError(error: Error) {
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk .* failed/i.test(`${error.name} ${error.message}`)
}

class PageErrorBoundary extends Component<{ children: ReactNode; resetKey: string; onDashboard: () => void }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('SANTRA page error:', error, info.componentStack)
    // A page's code that cannot be fetched usually means a new version was published while this tab was open.
    // Reload once on our own; the flag stops a loop if the problem is something else.
    if (isChunkLoadError(error)) {
      try {
        if (window.sessionStorage.getItem(RELOADED_KEY) !== '1') {
          window.sessionStorage.setItem(RELOADED_KEY, '1')
          window.location.reload()
        }
      } catch { /* storage unavailable: show the screen below */ }
    }
  }
  componentDidUpdate(previous: { resetKey: string }) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="surface mx-auto mt-10 max-w-lg p-6 text-center sm:p-7">
        <AlertTriangle size={32} className="mx-auto text-warning" aria-hidden="true" />
        <h2 className="mt-3 font-display text-h3 font-bold text-ink">This page hit a problem</h2>
        <p className="mx-auto mt-2 max-w-[44ch] text-body text-ink-2">Nothing you saved is lost. Reload this page, or go back to the dashboard.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button variant="primary" icon={<RefreshCw size={16} aria-hidden="true" />} onClick={() => window.location.reload()}>Reload this page</Button>
          <Button variant="secondary" onClick={() => { this.props.onDashboard(); this.setState({ error: null }) }}>Go to the dashboard</Button>
        </div>
        <details className="mt-5 border-t border-line-soft pt-3 text-left">
          <summary className="min-h-10 cursor-pointer py-2 text-label font-semibold text-ink-2">Details for your administrator</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-surface-2 px-3 py-2 font-mono text-meta text-ink-2">{this.state.error.message}</pre>
        </details>
      </div>
    )
  }
}

/** The page named in the address (#key), with older names such as #dlr opening the page they became. */
function hashNavKey(): string | null {
  return knownNavKey(window.location.hash.replace(/^#\/?/, '').split('?')[0])
}

function readInitialNav(): string {
  if (typeof window === 'undefined') return 'dashboard'
  const fromHash = hashNavKey()
  if (fromHash) return fromHash
  try {
    const stored = knownNavKey(window.localStorage.getItem('sentrava.activeNav'))
    if (stored) return stored
  } catch { /* ignore */ }
  return 'dashboard'
}

function readInitialRecent(): string[] {
  try {
    const raw = window.localStorage.getItem('sentrava.recentNav')
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string' && Boolean(navByKey[key])).slice(0, 5) : []
  } catch { return [] }
}

/** Pages for the phone's bottom bar, in order of preference; the first four the role may open are shown, then Menu. */
const mobileNavKeys = ['dashboard', 'departments', 'permits', 'gate-dashboard', 'security-gate', 'worker-registration', 'whatsapp', 'ai']
const MOBILE_NAV_PAGES = 4

export default function App({ onReady }: { onReady?: () => void }) {
  const queryClient = useQueryClient()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const [activeNav, setActiveNav] = useState<string>(readInitialNav)
  const [recentNav, setRecentNav] = useState<string[]>(readInitialRecent)
  const [collapsed, setCollapsed] = useLocalStorageState<boolean>('sentrava.sidebarCollapsed', false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [period, setPeriodState] = useLocalStorageState<PeriodKey>('sentrava.period', 'week')
  const [projectId, setProjectIdState] = useState<string>(() => getActiveProjectId())
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteSeed, setPaletteSeed] = useState('')
  const [locked, setLocked] = useState(false)
  const [quickCreate, setQuickCreate] = useState<NavCreateConfig | null>(null)
  const [pendingAiPrompt, setPendingAiPrompt] = useState<PendingPrompt | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [pendingRecord, setPendingRecord] = useState<{ id: string; type?: string; module?: string; nonce: number } | null>(null)
  // An emailed activation link (#activate=CODE) opens the sign-in screen at "Activate your account".
  const [manualLogin, setManualLogin] = useState(() => typeof window !== 'undefined' && /^#\/?activate\b/.test(window.location.hash))
  const [loginNotice, setLoginNotice] = useState<string | null>(null)
  const readyCalled = useRef(false)
  // Pieces that load on first use stay mounted once they have been needed.
  const [paletteWanted, setPaletteWanted] = useState(false)
  const [tourSignal, setTourSignal] = useState(0)
  const [tourWanted, setTourWanted] = useState(false)
  const idle = useIdle(2500)
  const promptNonce = useRef(0)

  // A page that loaded and stayed up for a while was not hit by a stale-version problem: allow one more automatic reload later.
  useEffect(() => {
    const timer = window.setTimeout(() => { try { window.sessionStorage.removeItem(RELOADED_KEY) } catch { /* ignore */ } }, 15000)
    return () => window.clearTimeout(timer)
  }, [])

  // "Show me around" from any menu: load the guide's code and start it.
  useEffect(() => {
    const onStart = () => { setTourWanted(true); setTourSignal((count) => count + 1) }
    window.addEventListener(TOUR_START_EVENT, onStart)
    return () => window.removeEventListener(TOUR_START_EVENT, onStart)
  }, [])

  // AI focus follows what the user is currently looking at: an open record's register, or the register workspace on screen.
  const requestedNavItem = getNav(activeNav)
  const navFocusType = requestedNavItem.kind === 'records' && requestedNavItem.types?.length === 1 ? requestedNavItem.types[0] : null
  const focusType = pendingRecord?.type ?? navFocusType
  // In sentence case ("Work permit"), like every other label; the register catalog keeps its own Title Case names.
  const focusLabel = focusType ? titleLabel(registerDefinition(focusType)?.label ?? focusType.replace(/_/g, ' ')) : null

  const authMeQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: ({ signal }) => authMe(signal),
    staleTime: 30_000,
    retry: 1,
  })
  const auth = authMeQuery.data
  const needsLogin = Boolean(auth && auth.authRequired && auth.authMode !== 'session')
  const showLogin = Boolean(auth && (needsLogin || (manualLogin && auth.authMode !== 'session')))

  const contextQuery = useQuery({
    queryKey: ['context'],
    queryFn: async ({ signal }) => {
      try {
        return await getContext(signal)
      } catch (error) {
        // The remembered project may no longer exist (for example after a workspace replaced the sample
        // projects). Ask again for every permitted project; the effect below then picks a valid one.
        if (!(error instanceof ApiError) || error.status !== 403 || getActiveProjectId() === 'all') throw error
        setActiveProjectId('all')
        return getContext(signal)
      }
    },
    enabled: Boolean(auth) && !needsLogin,
    staleTime: 60000,
    retry: 1,
  })
  const context = contextQuery.data
  const projects = useMemo(() => context?.projects ?? [], [context])
  // Only load conversations once a workspace session/context exists so the sign-in screen never calls protected APIs.
  const aiChat = useAiChat({ focusType, enabled: Boolean(context) })

  // Any 401 from an authenticated endpoint means the session expired or was ended elsewhere.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionToken('')
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth-me' })
      queryClient.setQueryData<AuthMeResponse | undefined>(['auth-me'], (current) => ({
        user: null,
        authMode: current?.authRequired ? 'anonymous' : 'dev-fallback',
        authRequired: Boolean(current?.authRequired),
      }))
      setLoginNotice('Your session has expired or was ended on another device. Sign in again to continue.')
      void queryClient.invalidateQueries({ queryKey: ['auth-me'] })
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient])

  // Dismiss the boot splash once auth and the initial context request (or sign-in screen) have resolved.
  useEffect(() => {
    if (readyCalled.current) return
    if (authMeQuery.isLoading) return
    if (!auth || showLogin) {
      readyCalled.current = true
      onReady?.()
      return
    }
    if (contextQuery.isLoading) return
    readyCalled.current = true
    onReady?.()
  }, [authMeQuery.isLoading, auth, showLogin, contextQuery.isLoading, onReady])

  // Make sure the stored project scope is still authorised; fall back to the first project.
  // With a single project there is no portfolio view: that project is always the active one.
  useEffect(() => {
    if (!context) return
    const ids = context.projects.map((project) => project.id)
    if (ids.includes(projectId) || (projectId === 'all' && ids.length !== 1)) return
    const fallback = ids[0] ?? 'all'
    setActiveProjectId(fallback)
    setProjectIdState(fallback)
  }, [context, projectId])

  const setProjectId = useCallback((id: string) => {
    setActiveProjectId(id)
    setProjectIdState(id)
    void queryClient.invalidateQueries()
  }, [queryClient])

  const navigate = useCallback((key: string) => {
    const next = knownNavKey(key) ?? 'dashboard'
    setMobileOpen(false)
    setActiveNav((previous) => {
      if (previous !== next) {
        setRecentNav((current) => {
          const updated = [previous, ...current.filter((item) => item !== previous && item !== next)].slice(0, 5)
          try { window.localStorage.setItem('sentrava.recentNav', JSON.stringify(updated)) } catch { /* ignore */ }
          return updated
        })
      }
      return next
    })
    try { window.localStorage.setItem('sentrava.activeNav', next) } catch { /* ignore */ }
    if (window.location.hash.replace(/^#\/?/, '') !== next) {
      try { window.history.pushState(null, '', `#${next}`) } catch { window.location.hash = next }
    }
  }, [])

  // Browser back / forward and manually edited hashes. An older page name (#dlr) opens its page and the address
  // is rewritten to the current name, so it can be bookmarked again.
  useEffect(() => {
    const readHash = () => {
      const address = window.location.hash.replace(/^#\/?/, '')
      const raw = address.split('?')[0]
      const key = knownNavKey(raw)
      if (key && key !== raw) {
        try { window.history.replaceState(null, '', `#${key}${address.slice(raw.length)}`) } catch { /* the old name still works */ }
      }
      return key
    }
    readHash()
    const onHash = () => {
      const key = readHash()
      if (key) setActiveNav((previous) => (previous === key ? previous : key))
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('popstate', onHash)
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('popstate', onHash) }
  }, [])

  const activeItem = useMemo<NavItem>(() => {
    const requested = getNav(activeNav)
    return canViewNavItem(requested, context) ? requested : getNav('dashboard')
  }, [activeNav, context])
  const effectiveNavKey = activeItem.key

  // A record sheet belongs to the page it was opened on: going to another page (a menu link, browser Back) closes it.
  const [sheetPage, setSheetPage] = useState(effectiveNavKey)
  if (sheetPage !== effectiveNavKey) {
    setSheetPage(effectiveNavKey)
    if (pendingRecord) setPendingRecord(null)
  }

  // If the signed-in role cannot open the stored page, fall back to its dashboard.
  useEffect(() => {
    if (!context) return
    const requested = getNav(activeNav)
    if (!canViewNavItem(requested, context)) navigate('dashboard')
  }, [context, activeNav, navigate])

  useEffect(() => {
    document.title = `${activeItem.label} - SANTRA`
  }, [activeItem.label])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' })
  }, [activeNav, projectId])

  const setPeriod = useCallback((next: PeriodKey) => setPeriodState(next), [setPeriodState])

  const openQuickCreate = useCallback((config: NavCreateConfig | null) => {
    if (config) {
      setQuickCreate(canCreateType(config.type, context) ? config : null)
      return
    }
    setQuickCreate(quickCreateNavItems(context, 1)[0]?.create ?? null)
  }, [context])

  const openLogin = useCallback(() => {
    setLoginNotice(null)
    setManualLogin(true)
  }, [])

  const logout = useCallback(async () => {
    try { await authLogout() } catch { /* the session may already be gone */ }
    setSessionToken('')
    setManualLogin(false)
    setLoginNotice(null)
    setAiOpen(false)
    setPaletteOpen(false)
    setPendingRecord(null)
    setQuickCreate(null)
    setLocked(false)
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth-me' })
    queryClient.setQueryData<AuthMeResponse | undefined>(['auth-me'], (current) => ({
      user: null,
      authMode: current?.authRequired ? 'anonymous' : 'dev-fallback',
      authRequired: Boolean(current?.authRequired),
    }))
    await queryClient.invalidateQueries({ queryKey: ['auth-me'] })
  }, [queryClient])

  const onLoggedIn = useCallback((result: LoginResponse) => {
    setManualLogin(false)
    setLoginNotice(null)
    setPendingRecord(null)
    setQuickCreate(null)
    setLocked(false)
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth-me' })
    queryClient.setQueryData<AuthMeResponse>(['auth-me'], { user: result.user, authMode: 'session', authRequired: result.authRequired })
    navigate('dashboard')
    void queryClient.invalidateQueries({ queryKey: ['context'] })
  }, [navigate, queryClient])

  const openAI = useCallback((prompt?: string) => {
    if (prompt && prompt.trim()) {
      promptNonce.current += 1
      setPendingAiPrompt({ prompt: prompt.trim(), id: promptNonce.current })
    }
    setAiOpen(true)
  }, [])

  const openCommandPalette = useCallback((query?: string) => {
    setPaletteSeed(query ?? '')
    setPaletteWanted(true)
    setPaletteOpen(true)
  }, [])

  const lockWorkspace = useCallback(() => {
    setPaletteOpen(false)
    setAiOpen(false)
    setMobileOpen(false)
    setLocked(true)
  }, [])

  const openRecord = useCallback((record: { id: string; type?: string; module?: string; status?: string }) => {
    // A finished registration is checked in ID cards, where Accept and Reject are.
    if (record.type === 'worker' && record.status === AWAITING_CHECK) {
      requestWorkerReview(record.id)
      navigate('id-cards')
      return
    }
    setPendingRecord({ id: record.id, type: record.type, module: record.module, nonce: Date.now() })
  }, [navigate])

  const warmPage = useCallback((key: string) => warmPageCode(key), [])
  const warmCommandPalette = useCallback(() => { void loadCommandPalette().catch(() => undefined) }, [])

  const consumeAiPrompt = useCallback(() => setPendingAiPrompt(null), [])
  const consumePendingRecord = useCallback(() => setPendingRecord(null), [])

  // Global keyboard shortcuts: Ctrl/Cmd+K opens the command palette.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (locked) return
        setPaletteSeed('')
        setPaletteWanted(true)
        setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [locked])

  const contextValue = useMemo<AppContextValue>(() => ({
    projectId, setProjectId, context, projects, activeNav: effectiveNavKey, navigate, recentNav, period, setPeriod,
    lockWorkspace, openLogin, logout, aiFocus: focusType && focusLabel ? { type: focusType, label: focusLabel } : null,
    openQuickCreate, openAI, openCommandPalette, paletteOpen, paletteSeed, setPaletteOpen,
    pendingAiPrompt, consumeAiPrompt, pendingRecord, openRecord, consumePendingRecord,
    warmPage, warmCommandPalette,
  }), [projectId, setProjectId, context, projects, effectiveNavKey, navigate, recentNav, period, setPeriod, lockWorkspace, openLogin, logout, focusType, focusLabel, openQuickCreate, openAI, openCommandPalette, paletteOpen, paletteSeed, pendingAiPrompt, consumeAiPrompt, pendingRecord, openRecord, consumePendingRecord, warmPage, warmCommandPalette])

  const effectiveCollapsed = collapsed && isDesktop
  // The side menu's visible width (the rail, plus the page list when it is open). Phones and tablets have none.
  const sidebarWidth = !isDesktop ? '0rem' : effectiveCollapsed ? '4.25rem' : '16.5rem'
  const mobileEntries = useMemo(() => mobileNavKeys
    .map((key) => navByKey[key])
    .filter((item): item is NavItem => Boolean(item) && canViewNavItem(item, context))
    .slice(0, MOBILE_NAV_PAGES), [context])

  // The phone menu is not drawn on a wide screen, so it never stays open behind the rail.
  const menuOpen = mobileOpen && !isDesktop

  // The first-time guide is only fetched when this person has not seen it yet (or asks for it).
  const tourUserKey = context?.authMode === 'session' && context.user ? `user:${context.user.id}` : 'local'
  const tourNeeded = Boolean(context) && !(context?.authMode === 'session' && context.user?.tourCompletedAt) && !tourSeenHere(tourUserKey)
  const mountTour = tourWanted || (tourNeeded && idle)

  const apiUnreachable = (authMeQuery.isError && !auth) || (contextQuery.isError && !context && !needsLogin)

  if (apiUnreachable) {
    const retry = () => {
      void authMeQuery.refetch()
      if (!needsLogin) void contextQuery.refetch()
    }
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-5 text-ink">
        <div className="surface w-full max-w-md p-6 text-center sm:p-8">
          <BrandLockup size={32} className="justify-center" />
          <h1 className="mt-6 font-display text-h2 font-bold text-ink">Can’t reach SANTRA</h1>
          <p className="mt-2 text-body text-ink-2">SANTRA can’t reach its server right now. Check your connection and try again. If it keeps happening, ask your administrator. Nothing you saved has been lost.</p>
          <details className="mt-4 border-t border-line-soft pt-3 text-left"><summary className="min-h-10 cursor-pointer py-2 text-label font-semibold text-ink-2">Details for your administrator</summary><div className="mt-1 font-mono text-meta text-ink-2">{((authMeQuery.error ?? contextQuery.error) as Error)?.message ?? 'Server unreachable'}</div></details>
          <Button variant="primary" size="lg" className="mt-5 w-full" loading={authMeQuery.isFetching || contextQuery.isFetching} icon={<RefreshCw size={16} aria-hidden="true" />} onClick={retry}>Try again</Button>
        </div>
      </div>
    )
  }

  if (!auth) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas text-ink">
        <BrandLockup size={36} subtitle />
      </div>
    )
  }

  if (showLogin) {
    return (
      <Suspense fallback={<div className="flex min-h-dvh items-center justify-center bg-canvas text-ink"><BrandLockup size={36} subtitle /></div>}>
        <LoginPage
          authRequired={Boolean(auth.authRequired)}
          notice={loginNotice}
          onLoggedIn={onLoggedIn}
          onDismiss={!auth.authRequired ? () => { setManualLogin(false); setLoginNotice(null) } : undefined}
        />
      </Suspense>
    )
  }

  if (!context) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas text-ink">
        <BrandLockup size={36} subtitle />
      </div>
    )
  }

  const page = (() => {
    switch (activeItem.kind) {
      case 'dashboard': return <DashboardPage />
      case 'monthly-report': return <MonthlyReportPage />
      case 'departments': return <DepartmentsPage />
      case 'command-centre': return <CommandCentrePage />
      case 'project-overview': return <ProjectOverviewPage />
      case 'projects': return <ProjectsPage />
      case 'gate-dashboard': return <GateDashboardPage />
      case 'gate-terminal': return <GateTerminalPage />
      case 'security-gate': return <SecurityGatePage />
      case 'worker-registration': return <WorkerRegistrationPage />
      case 'id-cards': return <IdCardsPage />
      case 'ai': return <BiggiePage chat={aiChat} />
      case 'analytics': return <AnalyticsPage />
      case 'reports': return <ReportsPage />
      case 'predictive-risk': return <PredictiveRiskPage />
      case 'notifications': return <NotificationsPage />
      case 'permissions': return <PermissionsPage />
      case 'audit': return <AuditLogsPage />
      case 'system': return <SystemHealthPage />
      case 'settings': return <OrgSettingsPage />
      case 'whatsapp': return <WhatsAppCentrePage />
      case 'users': return <UsersPage />
      case 'staff-directory': return <StaffDirectoryPage />
      case 'security-team': return <SecurityTeamPage />
      case 'id-card-control': return <IdCardControlPage />
      case 'legal-documents': return <LegalDocumentsPage />
      case 'induction-documents': return <InductionDocumentsPage />
      case 'permit-checklists': return <PermitChecklistsPage />
      case 'downloads': return <DownloadsPage section={downloadSectionForNavKey(activeItem.key)} />
      case 'records': return <RecordWorkspacePage item={activeItem} />
      default: return <DashboardPage />
    }
  })()

  return (
    <AppContext.Provider value={contextValue}>
      <div className="app-shell-root min-h-dvh bg-canvas text-ink" style={{ ['--sidebar-w' as string]: sidebarWidth }}>
        <div className="contents" inert={locked} aria-hidden={locked || undefined}>
        <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[400] focus:rounded-lg focus:bg-action focus:px-4 focus:py-2 focus:text-body focus:font-bold focus:text-on-action">Skip to main content</a>

        <Sidebar mobileOpen={menuOpen} onCloseMobile={() => setMobileOpen(false)} collapsed={effectiveCollapsed} onToggleCollapsed={() => setCollapsed((current) => !current)} desktop={isDesktop} onOpenNotifications={() => setNotificationsOpen(true)} />

        {/* The app frame: the fixed side menu and the page, which starts at the top of the window. A wide screen has
            no top bar (search, "+", Biggie, notifications and the account are in the side menu); a phone gets a slim
            one. No website footer: the founder's credit lives at the foot of the side menu and in the account menu. */}
        <div className={cn('flex min-h-dvh min-w-0 flex-col', isDesktop && 'pl-[var(--sidebar-w)]')}>
          {!isDesktop && <MobileTopbar onOpenNotifications={() => setNotificationsOpen(true)} />}
          {/* The generous bottom padding leaves Biggie room to stand below the content without covering it. */}
          <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1600px] flex-1 px-4 pb-56 pt-5 outline-none sm:px-6 lg:px-10 lg:pb-52 lg:pt-7">
            <PageErrorBoundary resetKey={`${effectiveNavKey}:${projectId}`} onDashboard={() => navigate('dashboard')}>
              <Suspense fallback={<PageSkeleton />}>
                <div key={`${effectiveNavKey}:${projectId}`}>{page}</div>
              </Suspense>
            </PageErrorBoundary>
          </main>
        </div>

        {/* Phones and tablets: the pages used most, then Menu for everything else. The page you are on is the
            black tag, as in the side menu. */}
        <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col border-t border-line bg-canvas px-1 pb-[env(safe-area-inset-bottom)] lg:hidden">
          {mobileEntries.map((item) => {
            const Icon = item.icon
            const active = effectiveNavKey === item.key && !menuOpen
            const label = item.short ?? item.label
            return (
              <button key={item.key} type="button" onClick={() => navigate(item.key)} onPointerDown={() => warmPage(item.key)} aria-current={effectiveNavKey === item.key ? 'page' : undefined} className={cn('flex min-h-[3.75rem] min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-micro transition-colors', active ? 'font-bold text-ink' : 'font-semibold text-ink-3 hover:text-ink')}>
                <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-colors', active && 'bg-ink text-canvas')}><Icon size={19} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" /></span>
                <span className="max-w-full truncate leading-none">{label}</span>
              </button>
            )
          })}
          <button
            type="button"
            data-tour="menu"
            onClick={() => setMobileOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            className={cn('flex min-h-[3.75rem] min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-micro transition-colors', menuOpen ? 'font-bold text-ink' : 'font-semibold text-ink-3 hover:text-ink')}
          >
            <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-colors', menuOpen && 'bg-ink text-canvas')}><Menu size={19} strokeWidth={menuOpen ? 2.2 : 1.8} aria-hidden="true" /></span>
            <span className="max-w-full truncate leading-none">Menu</span>
          </button>
        </nav>
        </div>

          {idle && <Later><BiggieCompanion hidden={effectiveNavKey === 'ai' || locked} /></Later>}
          {(aiOpen || idle) && <Later><AiDrawer open={aiOpen && !locked} onOpenChange={setAiOpen} chat={aiChat} pendingPrompt={pendingAiPrompt} onConsumePrompt={consumeAiPrompt} onOpenWorkspace={() => { setAiOpen(false); navigate('ai') }} /></Later>}
          <NotificationsSheet open={notificationsOpen && !locked} onOpenChange={setNotificationsOpen} />
          {(paletteWanted || paletteOpen) && <Later><CommandPalette /></Later>}
          {mountTour && <Later><GuidedTour disabled={locked} startSignal={tourSignal} /></Later>}
          {quickCreate && (
            <Later><RecordFormDialog open={Boolean(quickCreate)} onClose={() => setQuickCreate(null)} mode="create" config={quickCreate} onSaved={(record) => { if (record.type === 'permit') openRecord({ id: record.id, type: 'permit', module: record.module }) }} /></Later>
          )}
          {pendingRecord && (
            // Work permits open as the Permit to Work document; other records use the record sheet.
            <Later><RecordSheetRouter key={pendingRecord.nonce} recordId={pendingRecord.id} type={pendingRecord.type} module={pendingRecord.module} open={Boolean(pendingRecord)} onClose={consumePendingRecord} /></Later>
          )}
          {locked && <Later><LockScreen onUnlock={() => setLocked(false)} /></Later>}
      </div>
    </AppContext.Provider>
  )
}
