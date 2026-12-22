import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { AppContext, type AppContextValue, type PendingPrompt } from './lib/app-context'
import { ApiError, authLogout, authMe, getActiveProjectId, getContext, setActiveProjectId, setSessionToken, setUnauthorizedHandler } from './lib/api'
import { useLocalStorageState } from './lib/hooks'
import { canCreateType, canViewNavItem, getNav, navByKey, quickCreateNavItems, type NavCreateConfig, type NavItem } from './lib/navigation'
import { registerDefinition } from './lib/registers'
import type { AuthMeResponse, LoginResponse, PeriodKey } from './lib/types'
import { cn } from './lib/utils'
import { BrandLockup, ShieldMark } from './components/brand/Logo'
import { Sidebar } from './components/layout/Sidebar'
import { Topbar } from './components/layout/Topbar'
import { CommandPalette } from './components/layout/CommandPalette'
import { LockScreen } from './components/layout/LockScreen'
import { AiDrawer } from './components/ai/AiDrawer'
import { BiggieCompanion } from './components/ai/BiggieCompanion'
import { useAiChat } from './components/ai/use-ai-chat'
import { RecordFormDialog } from './components/records/RecordFormDialog'
import { Button } from './components/ui/primitives'
import { useMediaQuery } from './lib/hooks'
import { DashboardPage } from './pages/DashboardPage'
import { CommandCentrePage } from './pages/CommandCentrePage'
import { ProjectOverviewPage } from './pages/ProjectOverviewPage'
import { ProjectsPage } from './pages/ProjectsPage'
import { GateDashboardPage } from './pages/GateDashboardPage'
import { GateTerminalPage } from './pages/GateTerminalPage'
import { WorkerRegistrationPage } from './pages/WorkerRegistrationPage'
import { IdCardsPage } from './pages/IdCardsPage'
import { BiggiePage } from './pages/BiggiePage'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { ReportsPage } from './pages/ReportsPage'
import { PredictiveRiskPage } from './pages/PredictiveRiskPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { PermissionsPage } from './pages/PermissionsPage'
import { AuditLogsPage } from './pages/AuditLogsPage'
import { SystemHealthPage } from './pages/SystemHealthPage'
import { OrgSettingsPage } from './pages/OrgSettingsPage'
import { RecordWorkspacePage } from './pages/RecordWorkspacePage'
import { DepartmentsPage } from './pages/DepartmentsPage'
import { UsersPage } from './pages/UsersPage'
import { WhatsAppCentrePage } from './pages/WhatsAppCentrePage'
import { DownloadsPage } from './pages/DownloadsPage'
import { StaffDirectoryPage } from './pages/StaffDirectoryPage'
import { SecurityTeamPage } from './pages/SecurityTeamPage'
import { IdCardControlPage } from './pages/IdCardControlPage'
import { LegalDocumentsPage } from './pages/LegalDocumentsPage'
import { InductionDocumentsPage } from './pages/InductionDocumentsPage'
import { MonthlyReportPage } from './pages/MonthlyReportPage'
import { PermitChecklistsPage } from './pages/PermitChecklistsPage'
import { RecordSheetRouter } from './components/permits/RecordSheetRouter'
import { downloadSectionForNavKey } from './lib/downloads'
import { LoginPage } from './pages/LoginPage'
import { GuidedTour } from './components/tour/GuidedTour'

class PageErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('SENTRAVA page error:', error, info.componentStack) }
  componentDidUpdate(previous: { resetKey: string }) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="surface mx-auto mt-10 max-w-lg p-7 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-2xl border border-critical/25 bg-critical-soft text-critical"><AlertTriangle size={22} /></div>
        <h2 className="mt-4 font-display text-lg font-semibold tracking-tight text-ink">This view could not be displayed</h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">SENTRAVA caught an unexpected rendering error in this module. Your records are safe. Try reloading the view, or switch to another module.</p>
        <pre className="mt-3 overflow-x-auto rounded-lg border border-line-soft bg-surface-2 px-3 py-2 text-left font-mono text-[10.5px] text-ink-3">{this.state.error.message}</pre>
        <Button variant="primary" size="sm" className="mt-4" icon={<RefreshCw size={13} />} onClick={() => this.setState({ error: null })}>Try again</Button>
      </div>
    )
  }
}

function readInitialNav(): string {
  if (typeof window === 'undefined') return 'dashboard'
  const fromHash = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  if (fromHash && navByKey[fromHash]) return fromHash
  try {
    const stored = window.localStorage.getItem('sentrava.activeNav')
    if (stored && navByKey[stored]) return stored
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

const mobileNavKeys = ['dashboard', 'departments', 'permits', 'gate-dashboard', 'worker-registration', 'whatsapp', 'ai']

export default function App({ onReady }: { onReady?: () => void }) {
  const queryClient = useQueryClient()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const [activeNav, setActiveNav] = useState<string>(readInitialNav)
  const [recentNav, setRecentNav] = useState<string[]>(readInitialRecent)
  const [collapsed, setCollapsed] = useLocalStorageState<boolean>('sentrava.sidebarCollapsed', false)
  const [mobileOpen, setMobileOpen] = useState(false)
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
  const promptNonce = useRef(0)

  // AI focus follows what the user is currently looking at: an open record's register, or the register workspace on screen.
  const requestedNavItem = getNav(activeNav)
  const navFocusType = requestedNavItem.kind === 'records' && requestedNavItem.types?.length === 1 ? requestedNavItem.types[0] : null
  const focusType = pendingRecord?.type ?? navFocusType
  const focusLabel = focusType ? (registerDefinition(focusType)?.label ?? focusType.replace(/_/g, ' ')) : null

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
    const next = navByKey[key] ? key : 'dashboard'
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

  // Browser back / forward and manually edited hashes.
  useEffect(() => {
    const onHash = () => {
      const key = window.location.hash.replace(/^#\/?/, '').split('?')[0]
      if (key && navByKey[key]) setActiveNav((previous) => (previous === key ? previous : key))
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

  // If the signed-in role cannot open the stored page, fall back to its dashboard.
  useEffect(() => {
    if (!context) return
    const requested = getNav(activeNav)
    if (!canViewNavItem(requested, context)) navigate('dashboard')
  }, [context, activeNav, navigate])

  useEffect(() => {
    document.title = `${activeItem.label} · SENTRAVA`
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
    setPaletteOpen(true)
  }, [])

  const lockWorkspace = useCallback(() => {
    setPaletteOpen(false)
    setAiOpen(false)
    setMobileOpen(false)
    setLocked(true)
  }, [])

  const openRecord = useCallback((record: { id: string; type?: string; module?: string }) => {
    setPendingRecord({ id: record.id, type: record.type, module: record.module, nonce: Date.now() })
  }, [])

  const consumeAiPrompt = useCallback(() => setPendingAiPrompt(null), [])
  const consumePendingRecord = useCallback(() => setPendingRecord(null), [])

  // Global keyboard shortcuts: Ctrl/Cmd+K opens the command palette.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (locked) return
        setPaletteSeed('')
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
  }), [projectId, setProjectId, context, projects, effectiveNavKey, navigate, recentNav, period, setPeriod, lockWorkspace, openLogin, logout, focusType, focusLabel, openQuickCreate, openAI, openCommandPalette, paletteOpen, paletteSeed, pendingAiPrompt, consumeAiPrompt, pendingRecord, openRecord, consumePendingRecord])

  const effectiveCollapsed = collapsed && isDesktop
  const mobileEntries = useMemo(() => mobileNavKeys
    .map((key) => navByKey[key])
    .filter((item): item is NavItem => Boolean(item) && canViewNavItem(item, context))
    .slice(0, 5), [context])

  const apiUnreachable = (authMeQuery.isError && !auth) || (contextQuery.isError && !context && !needsLogin)

  if (apiUnreachable) {
    const retry = () => {
      void authMeQuery.refetch()
      if (!needsLogin) void contextQuery.refetch()
    }
    return (
      <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas p-5 text-ink">
        <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-60" />
        <div className="pointer-events-none absolute left-1/2 top-1/3 size-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.28), transparent 62%)' }} />
        <div className="relative w-full max-w-md rounded-[1.6rem] border border-line bg-surface/95 p-7 text-center shadow-[var(--shadow-pop)] sm:p-9">
          <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl border border-gold-bright/25 bg-gold-soft"><ShieldMark size={32} /></div>
          <BrandLockup size={32} className="justify-center" />
          <h1 className="mt-6 font-display text-[22px] font-semibold tracking-tight text-ink">Can’t reach SENTRAVA</h1>
          <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">SENTRAVA can’t reach its server right now. Check your connection and try again. If it keeps happening, ask your administrator. Nothing you saved has been lost.</p>
          <details className="mt-4 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-left"><summary className="cursor-pointer text-[11px] font-semibold text-ink-2">Technical details</summary><div className="mt-1.5 font-mono text-[10.5px] leading-relaxed text-ink-3">{((authMeQuery.error ?? contextQuery.error) as Error)?.message ?? 'Server unreachable'}</div></details>
          <Button variant="primary" size="md" className="mt-6 w-full" loading={authMeQuery.isFetching || contextQuery.isFetching} icon={<RefreshCw size={14} />} onClick={retry}>Retry connection</Button>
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
      <LoginPage
        authRequired={Boolean(auth.authRequired)}
        notice={loginNotice}
        onLoggedIn={onLoggedIn}
        onDismiss={!auth.authRequired ? () => { setManualLogin(false); setLoginNotice(null) } : undefined}
      />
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
      <div className="app-shell-root min-h-dvh bg-canvas text-ink" style={{ ['--sidebar-w' as string]: effectiveCollapsed ? '78px' : '272px' }}>
        <div className="contents" inert={locked} aria-hidden={locked || undefined}>
        <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[400] focus:rounded-lg focus:bg-gold-bright focus:px-4 focus:py-2 focus:text-[13px] focus:font-bold focus:text-[#13213A]">Skip to main content</a>

        <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} collapsed={effectiveCollapsed} onToggleCollapsed={() => setCollapsed((current) => !current)} />

        <div className={cn('flex min-h-dvh min-w-0 flex-col transition-[padding-left] duration-300 ease-[cubic-bezier(.2,.7,.2,1)]', isDesktop && 'pl-[var(--sidebar-w)]')}>
          <Topbar onOpenSidebar={() => setMobileOpen(true)} />
          <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1560px] flex-1 px-4 pb-36 pt-5 outline-none sm:px-6 lg:px-7 lg:pb-40">
            <PageErrorBoundary resetKey={`${effectiveNavKey}:${projectId}`}>
              <div key={`${effectiveNavKey}:${projectId}`} className="animate-fade-up">{page}</div>
            </PageErrorBoundary>
            <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-5 text-[10.5px] text-ink-3">
              <span><span className="font-bold tracking-[0.14em] text-ink-2">SENTRAVA</span> · Your Site. Your Team. Your Intelligence.</span>
              <span>Founded &amp; envisioned by Logesh Kannan · v2.0</span>
            </footer>
          </main>
        </div>

        {/* Mobile bottom navigation */}
        <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-30 grid auto-cols-fr grid-flow-col border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
          {mobileEntries.map((item) => {
            const Icon = item.icon
            const active = effectiveNavKey === item.key
            const label = item.key === 'whatsapp' ? 'WhatsApp' : item.key === 'gate-dashboard' ? 'Gate' : item.key === 'worker-registration' ? 'Onboard' : item.key === 'departments' ? 'Depts' : item.label
            return (
              <button key={item.key} type="button" onClick={() => navigate(item.key)} aria-current={active ? 'page' : undefined} className={cn('relative flex min-w-0 flex-col items-center gap-0.5 px-1 py-2.5 text-[9.5px] font-bold transition-colors', active ? 'text-gold' : 'text-ink-3')}>
                {active && <span className="absolute top-0 h-[2.5px] w-7 rounded-full bg-gold-bright" />}
                <Icon size={18} strokeWidth={active ? 2.2 : 1.8} />
                <span className="max-w-full truncate">{label}</span>
              </button>
            )
          })}
        </nav>
        </div>

        <BiggieCompanion hidden={effectiveNavKey === 'ai' || locked} />
        <AiDrawer open={aiOpen && !locked} onOpenChange={setAiOpen} chat={aiChat} pendingPrompt={pendingAiPrompt} onConsumePrompt={consumeAiPrompt} onOpenWorkspace={() => { setAiOpen(false); navigate('ai') }} />
        <CommandPalette />
        <GuidedTour disabled={locked} />

        {quickCreate && (
          <RecordFormDialog open={Boolean(quickCreate)} onClose={() => setQuickCreate(null)} mode="create" config={quickCreate} onSaved={(record) => { if (record.type === 'permit') openRecord({ id: record.id, type: 'permit', module: record.module }) }} />
        )}
        {pendingRecord && (
          // Work permits open as the Permit to Work document; other records use the record sheet.
          <RecordSheetRouter key={pendingRecord.nonce} recordId={pendingRecord.id} type={pendingRecord.type} module={pendingRecord.module} open={Boolean(pendingRecord)} onClose={consumePendingRecord} />
        )}
        {locked && <LockScreen onUnlock={() => setLocked(false)} />}
      </div>
    </AppContext.Provider>
  )
}
