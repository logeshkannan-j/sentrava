import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownLeft, ArrowLeft, ArrowUpRight, BadgeCheck, Camera, CheckCircle2, Clock3, DoorOpen, IdCard, Loader2, LogIn, LogOut, QrCode as QrIcon,
  ScanLine, ShieldAlert, ShieldCheck, UserCheck, XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, gateAction, gateScan, getGate } from '../lib/api'
import { useLocalStorageState } from '../lib/hooks'
import type { GateEvent, GateScan } from '../lib/types'
import { cn, formatTime, titleCase } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { InlineAlert, ErrorState } from '../components/ui/states'
import { SegmentedControl } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'
import { WorkerPortrait } from '../components/brand/WorkerPortrait'
import { CameraQrScanner } from '../components/idcards/CameraQrScanner'
import { CAMERA_SUPPORT_MESSAGE, cameraScanSupport, type CameraScanSupport } from '../lib/camera-scan'
import { photoPath, usePhotoSrc } from '../lib/id-cards'

type Method = 'QR scan' | 'Manual entry' | 'ID card' | 'ANPR'
type Outcome =
  | { kind: 'success'; event: GateEvent; scan: GateScan; at: number }
  | { kind: 'denied'; message: string; logged: boolean }

const DEMO_CODES: Array<{ code: string; hint: string }> = [
  { code: 'WRK-08421', hint: 'Worker · inside' },
  { code: 'WRK-09118', hint: 'Worker · inside' },
  { code: 'WRK-07764', hint: 'Worker · outside' },
  { code: 'GA-001', hint: 'Gate pass' },
  { code: 'VIS-0209', hint: 'Visitor · pending' },
  { code: 'VIS-0214', hint: 'Visitor · approved' },
  { code: 'VEH-0341', hint: 'Vehicle' },
  { code: 'UNKNOWN-8841', hint: 'Unknown credential' },
]

// Gates of the bundled sample site; a workspace without a site layout uses one main gate.
const SAMPLE_GATES = ['North Gate', 'East Gate', 'Tunnel Gate', 'West Gate']
const WORKSPACE_GATES = ['Main Gate']

function kindLabel(kind?: string): string {
  switch (kind) {
    case 'worker': return 'Worker'
    case 'access': return 'Gate pass'
    case 'visitor': return 'Visitor'
    case 'vehicle': return 'Vehicle'
    default: return 'Unknown'
  }
}

function kindMethod(kind: string | undefined, method: Method): Method {
  if (kind === 'vehicle' && method === 'QR scan') return 'ANPR'
  return method
}

export function GateTerminalPage() {
  const { projectId, projects, setProjectId, navigate } = useApp()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [gate, setGate] = useLocalStorageState<string>('sentrava.gateTerminal.gate', 'North Gate')
  const [method, setMethod] = useLocalStorageState<Method>('sentrava.gateTerminal.method', 'QR scan')
  const [code, setCode] = useState('')
  const [scan, setScan] = useState<GateScan | null>(null)
  const [scanning, setScanning] = useState(false)
  const [acting, setActing] = useState(false)
  const [logging, setLogging] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [manualFallback, setManualFallback] = useState(false)
  const [clock, setClock] = useState(() => new Date())
  const inputRef = useRef<HTMLInputElement>(null)
  const scanSeq = useRef(0)
  const [cameraSupport, setCameraSupport] = useState<CameraScanSupport | null>(null)
  useEffect(() => { void cameraScanSupport().then(setCameraSupport) }, [])

  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => getGate(signal) })
  const data = gateQuery.data
  const activeProject = projects.find((project) => project.id === projectId)
  const sampleSite = !data || data.gateLocations.length > 0
  const gates = sampleSite ? SAMPLE_GATES : WORKSPACE_GATES
  useEffect(() => {
    if (!gates.includes(gate)) setGate(gates[0])
  }, [gate, gates, setGate])
  const readOnlyScope = projectId === 'all'
  const canOperate = data?.canOperate ?? false

  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  const focusInput = useCallback(() => {
    window.setTimeout(() => inputRef.current?.focus(), 30)
  }, [])

  useEffect(() => { focusInput() }, [focusInput, gate])

  const invalidateGate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['gate'] })
    void queryClient.invalidateQueries({ queryKey: ['gate', projectId] })
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    void queryClient.invalidateQueries({ queryKey: ['overview'] })
    void queryClient.invalidateQueries({ queryKey: ['records'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }, [projectId, queryClient])

  const reset = useCallback(() => {
    scanSeq.current += 1
    setScan(null)
    setOutcome(null)
    setCode('')
    setScanning(false)
    focusInput()
  }, [focusInput])

  const runScan = useCallback(async (raw: string) => {
    const value = raw.trim()
    if (!value) return
    if (readOnlyScope) {
      toast.toast({ title: 'Select a specific project', description: 'Gate operations need an active project. Choose one in the top bar to continue.', variant: 'warning' })
      return
    }
    const seq = ++scanSeq.current
    setScanning(true)
    setOutcome(null)
    setScan(null)
    try {
      const result = await gateScan({ code: value, gate, direction: 'IN' })
      if (seq !== scanSeq.current) return
      setScan(result)
      setCode(result.code || value.toUpperCase())
      if (result.found && result.eligible) {
        inputRef.current?.blur()
      } else {
        focusInput()
      }
    } catch (caught) {
      if (seq !== scanSeq.current) return
      toast.error('Scan failed', (caught as Error).message)
    } finally {
      if (seq === scanSeq.current) setScanning(false)
    }
  }, [focusInput, gate, readOnlyScope, toast])

  const confirmMovement = useCallback(async () => {
    if (!scan?.found || !scan.eligible || !scan.suggestedDirection || acting) return
    const direction = scan.suggestedDirection
    const usedMethod = kindMethod(scan.kind, method)
    setActing(true)
    try {
      const response = await gateAction({ code: scan.code, direction, gate, method: usedMethod, logDenied: false })
      setOutcome({ kind: 'success', event: response.event, scan: response.scan, at: Date.now() })
      scanSeq.current += 1
      toast.success(direction === 'IN' ? `${response.event.name ?? scan.name} admitted` : `${response.event.name ?? scan.name} exit recorded`, `${scan.code} · ${direction === 'IN' ? 'Entry' : 'Exit'} at ${gate} · ${usedMethod}`)
      invalidateGate()
    } catch (caught) {
      const error = caught as ApiError
      if (error instanceof ApiError && error.payload && typeof error.payload === 'object' && 'scan' in error.payload) {
        const nextScan = (error.payload as { scan?: GateScan }).scan
        if (nextScan) setScan(nextScan)
      }
      toast.error('Movement not recorded', error.message)
      invalidateGate()
    } finally {
      setActing(false)
    }
  }, [acting, gate, invalidateGate, method, scan, toast])

  const logDeniedAttempt = useCallback(async () => {
    if (logging || readOnlyScope) return
    const targetCode = (scan?.code || code).trim().toUpperCase()
    if (!targetCode) return
    setLogging(true)
    try {
      if (!scan || !scan.found) {
        await gateScan({ code: targetCode, logDenied: true, gate, direction: 'IN' })
      } else {
        // The gate action endpoint records the denied attempt and rejects the movement for ineligible credentials.
        try {
          await gateAction({ code: targetCode, direction: scan.suggestedDirection ?? 'IN', gate, method: kindMethod(scan.kind, method), logDenied: true })
        } catch (caught) {
          if (!(caught instanceof ApiError)) throw caught
        }
      }
      setOutcome({ kind: 'denied', message: scan?.message ?? 'Access denied — credential not registered for the active project.', logged: true })
      toast.toast({ title: 'Denied attempt logged', description: `${targetCode} · ${gate} · recorded in the gate register.`, variant: 'warning' })
      invalidateGate()
    } catch (caught) {
      toast.error('Could not log the denied attempt', (caught as Error).message)
    } finally {
      setLogging(false)
    }
  }, [code, gate, invalidateGate, logging, method, readOnlyScope, scan, toast])

  // The Escape shortcut must clear a review or outcome even when focus has moved to a button (e.g. after "Look up credential").
  useEffect(() => {
    if (!scan && !outcome) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return
      event.preventDefault()
      reset()
    }
    window.addEventListener('keydown', onEscape)
    return () => window.removeEventListener('keydown', onEscape)
  }, [outcome, reset, scan])

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Enter') { event.preventDefault(); void runScan(code) }
    if (event.key === 'Escape') { event.preventDefault(); reset() }
  }

  const stats = data?.stats
  const recent = useMemo(() => (data?.events ?? []).slice(0, 10), [data])
  const isInsideNow = scan?.currentState === 'Inside'
  const eligible = Boolean(scan?.found && scan.eligible)
  const checks = scan ? [scan.identification, scan.induction, scan.authorization].filter((item): item is NonNullable<typeof item> => Boolean(item)) : []
  const workerPhoto = scan?.kind === 'worker' ? scan.worker : undefined

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Security & Access · Gate Terminal"
        title="Gate Terminal"
        description={readOnlyScope ? 'Fast, distraction-free gate check-in for the gate operator.' : `${activeProject?.name ?? 'Active project'} · Record entries, exits and denied attempts at the gate in seconds.`}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<ArrowLeft size={13} />} onClick={() => navigate('gate-dashboard')}>Gate Control Room</Button>
            <Button variant="secondary" size="sm" icon={<QrIcon size={13} />} onClick={() => navigate('worker-registration')}>Register worker</Button>
          </>
        }
      />

      {readOnlyScope && (
        <InlineAlert tone="warning" title="Portfolio scope is read-only">
          Gate operations must be recorded against a specific project.
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.slice(0, 3).map((project) => (
              <Button key={project.id} size="xs" variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>
            ))}
          </div>
        </InlineAlert>
      )}

      <div className="grid gap-4 xl:grid-cols-12">
        {/* Terminal */}
        <section className="relative overflow-hidden rounded-[1.4rem] border border-[#22324a] bg-[linear-gradient(150deg,#131e31_0%,#0c131f_52%,#080d16_100%)] text-white shadow-[0_32px_80px_-38px_rgba(0,0,0,.9)] xl:col-span-7" aria-label="Gate scan terminal">
          <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-60" />
          <div className="pointer-events-none absolute -right-24 -top-28 size-72 rounded-full" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.2), transparent 64%)' }} />

          {/* Terminal header */}
          <div className="relative flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-3 sm:px-5">
            <span className="inline-flex items-center gap-2 rounded-lg border border-[#8DB9F0]/30 bg-[#8DB9F0]/10 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#F5B69E]">
              <span className={cn('size-1.5 rounded-full', readOnlyScope ? 'bg-[#F5B69E]' : 'bg-[#20A779] animate-pulse-soft')} />
              Terminal online
            </span>
            <span className="hidden text-[11px] font-semibold text-[#8FA0B8] sm:inline">{activeProject?.code ?? 'Portfolio'} · {activeProject?.location ?? 'All sites'}</span>
            <span className="ml-auto font-mono text-[13px] font-bold tabular-nums tracking-wide text-[#E7ECF4]" aria-label="Terminal clock">
              {clock.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
            </span>
            <span className="hidden text-[10px] font-bold uppercase tracking-[0.14em] text-[#7F90A8] sm:inline">{clock.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
          </div>

          {/* Controls */}
          <div className="relative flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-3 sm:px-5">
            <label className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#8FA0B8]">
              Gate
              <select
                value={gate}
                onChange={(event) => { setGate(event.target.value); reset() }}
                className="h-8 rounded-lg border border-white/12 bg-[#111b2b] px-2.5 text-[12px] font-bold text-white outline-none focus-visible:outline-2 focus-visible:outline-[#8DB9F0]"
                aria-label="Select gate"
              >
                {gates.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#8FA0B8]">Mode</span>
              <SegmentedControl<Method>
                size="sm"
                value={method}
                onChange={(next) => { setMethod(next); reset() }}
                options={[{ value: 'QR scan', label: 'QR' }, { value: 'ID card', label: 'ID card' }, { value: 'Manual entry', label: 'Manual' }, { value: 'ANPR', label: 'ANPR' }]}
                className="border-white/10 bg-white/[0.04]"
              />
            </div>
            <span className="ml-auto inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-[#8FA0B8]" title={cameraSupport && cameraSupport !== 'yes' ? CAMERA_SUPPORT_MESSAGE[cameraSupport] : undefined}><Camera size={12} className="text-[#8DB9F0]" />{cameraSupport === 'yes' ? 'Camera scanning available' : 'QR scanner or typed ID'}</span>
          </div>

          <div className="relative p-4 sm:p-5">
            {outcome?.kind === 'success' ? (
              <SuccessPanel outcome={outcome} onNext={reset} />
            ) : outcome?.kind === 'denied' ? (
              <DeniedPanel outcome={outcome} code={scan?.code || code} onNext={reset} />
            ) : scan ? (
              <ScanResultPanel
                scan={scan}
                gate={gate}
                isInsideNow={isInsideNow}
                eligible={eligible}
                checks={checks}
                workerPhoto={workerPhoto}
                acting={acting}
                logging={logging}
                onConfirm={() => void confirmMovement()}
                onLogDenied={() => void logDeniedAttempt()}
                onClear={reset}
                manualFallback={manualFallback}
              />
            ) : (
              <ScannerIdle
                code={code}
                setCode={setCode}
                scanning={scanning}
                method={method}
                disabled={readOnlyScope}
                manualFallback={manualFallback}
                setManualFallback={setManualFallback}
                inputRef={inputRef}
                onKeyDown={onKeyDown}
                onScan={() => void runScan(code)}
                onPick={(value) => { setCode(value); void runScan(value) }}
                showDemoCodes={sampleSite}
                cameraSupport={cameraSupport}
              />
            )}

            {/* Scanner input bar — visible while reviewing an eligible or ineligible scan */}
            {scan && (
              <form
                className="mt-4 flex flex-col gap-2 sm:flex-row"
                onSubmit={(event) => { event.preventDefault(); const value = code.trim(); if (value) void runScan(value) }}
              >
                <div className="relative flex-1">
                  <ScanLine size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8DB9F0]" />
                  <input
                    ref={inputRef}
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder="Scan next credential or type ID…"
                    aria-label="Scan or type credential ID"
                    className="h-11 w-full rounded-xl border border-white/12 bg-[#0a101a]/80 pl-10 pr-3 font-mono text-[13px] font-bold uppercase tracking-wide text-white outline-none placeholder:font-sans placeholder:font-medium placeholder:normal-case placeholder:tracking-normal placeholder:text-[#64748B] focus:border-[#8DB9F0]/60 focus:ring-2 focus:ring-[#8DB9F0]/20"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                <Button type="submit" variant="primary" size="md" loading={scanning} icon={<ScanLine size={15} />} disabled={!code.trim() || readOnlyScope} className="h-11 shrink-0">Scan credential</Button>
              </form>
            )}
          </div>
        </section>

        {/* Side column */}
        <aside className="space-y-4 xl:col-span-5">
          <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-2">
            {[
              { label: 'Entries today', value: stats?.entriesToday ?? '—', icon: LogIn, tone: 'text-success bg-success-soft border-success/25' },
              { label: 'Exits today', value: stats?.exitsToday ?? '—', icon: LogOut, tone: 'text-info bg-info-soft border-info/25' },
              { label: 'Denied today', value: stats?.deniedToday ?? '—', icon: ShieldAlert, tone: 'text-critical bg-critical-soft border-critical/25' },
              { label: 'Workers inside', value: stats ? `${stats.insideWorkers}/${stats.totalWorkforce}` : '—', icon: UserCheck, tone: 'text-gold bg-gold-soft border-gold-bright/25' },
            ].map((item) => {
              const Icon = item.icon
              return (
                <div key={item.label} className="surface-flat flex items-center gap-3 p-3">
                  <span className={cn('grid size-9 shrink-0 place-items-center rounded-xl border', item.tone)}><Icon size={16} /></span>
                  <div className="min-w-0">
                    <div className="truncate text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-3">{item.label}</div>
                    <div className="font-display text-[18px] font-semibold leading-tight text-ink">{item.value}</div>
                  </div>
                </div>
              )
            })}
          </section>

          {gateQuery.isError && !data && <ErrorState compact message={(gateQuery.error as Error).message} onRetry={() => { void gateQuery.refetch() }} />}

          <section className="surface overflow-hidden">
            <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
              <div>
                <div className="eyebrow">Live gate register</div>
                <h2 className="mt-0.5 font-display text-[14px] font-semibold tracking-tight text-ink">Recent movements</h2>
              </div>
              <Badge tone="neutral" dot>{recent.length} shown</Badge>
            </div>
            {recent.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-ink-2">No gate movements recorded yet. Scan a credential to begin.</div>
            ) : (
              <ul className="max-h-[360px] divide-y divide-line-soft overflow-y-auto muted-scroll">
                {recent.map((event) => (
                  <li key={event.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg border', event.result === 'Denied' ? 'border-critical/25 bg-critical-soft text-critical' : event.direction === 'IN' ? 'border-success/25 bg-success-soft text-success' : 'border-info/25 bg-info-soft text-info')}>
                      {event.result === 'Denied' ? <XCircle size={14} /> : event.direction === 'IN' ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[12px] font-bold text-ink">{event.name || titleCase(event.kind)}</span>
                        <span className="hidden shrink-0 font-mono text-[10px] font-bold text-gold sm:inline">{event.code}</span>
                      </div>
                      <div className="truncate text-[10.5px] text-ink-3">{event.result === 'Denied' ? 'Denied · ' : ''}{event.direction} · {event.gate} · {event.method}{event.result === 'Denied' ? ` · ${event.detail}` : ''}</div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-ink-3">{formatTime(event.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line-soft px-4 py-2.5 text-[10.5px] text-ink-3">Entries and exits update worker status immediately across dashboards and reports.</div>
          </section>

          {canOperate === false && data && !readOnlyScope && (
            <InlineAlert tone="warning" title="Read-only gate role">Your configured role ({titleCase(data.role)}) can scan credentials but cannot record gate movements.</InlineAlert>
          )}
        </aside>
      </div>
    </div>
  )
}

function ScannerIdle({
  code, setCode, scanning, method, disabled, manualFallback, setManualFallback, inputRef, onKeyDown, onScan, onPick, showDemoCodes, cameraSupport,
}: {
  code: string
  setCode: (value: string) => void
  scanning: boolean
  method: Method
  disabled: boolean
  manualFallback: boolean
  setManualFallback: (value: boolean) => void
  inputRef: RefObject<HTMLInputElement | null>
  onKeyDown: (event: ReactKeyboardEvent) => void
  onScan: () => void
  onPick: (value: string) => void
  /** The sample credentials only exist in the bundled sample dataset. */
  showDemoCodes: boolean
  cameraSupport: CameraScanSupport | null
}) {
  const showManual = manualFallback || method === 'Manual entry'
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraNote, setCameraNote] = useState('')
  const openCamera = () => {
    if (cameraSupport === 'yes') { setCameraNote(''); setCameraOpen(true) }
    else setCameraNote(CAMERA_SUPPORT_MESSAGE[cameraSupport ?? 'no-reader'])
  }
  return (
    <div className="animate-fade-in">
      {/* QR display area */}
      {!showManual ? (
        <div className="relative mx-auto flex max-w-md flex-col items-center rounded-2xl border border-dashed border-[#8DB9F0]/30 bg-[#080d16]/50 px-6 py-7 text-center">
          {cameraOpen && !disabled ? (
            <CameraQrScanner onResult={(value) => { setCameraOpen(false); onPick(value) }} onClose={() => setCameraOpen(false)} />
          ) : (
          <div className="relative grid size-36 place-items-center">
            <span className="absolute inset-0 rounded-[1.6rem] border-2 border-[#8DB9F0]/25" />
            <span className="absolute left-0 top-0 size-7 rounded-tl-[1.4rem] border-l-[3px] border-t-[3px] border-[#8DB9F0]" />
            <span className="absolute right-0 top-0 size-7 rounded-tr-[1.4rem] border-r-[3px] border-t-[3px] border-[#8DB9F0]" />
            <span className="absolute bottom-0 left-0 size-7 rounded-bl-[1.4rem] border-b-[3px] border-l-[3px] border-[#8DB9F0]" />
            <span className="absolute bottom-0 right-0 size-7 rounded-br-[1.4rem] border-b-[3px] border-r-[3px] border-[#8DB9F0]" />
            <QrIcon size={62} strokeWidth={1.2} className="text-[#8DB9F0]/80" />
            {scanning && <span className="pointer-events-none absolute inset-x-3 top-1/2 h-0.5 rounded-full bg-[#8DB9F0] shadow-[0_0_18px_4px_rgba(141,185,240,.55)]" style={{ animation: 'scan 1.1s ease-in-out infinite' }} />}
          </div>
          )}
          <div className="mt-4 text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#F5B69E]">{scanning ? 'Reading credential…' : cameraOpen ? 'Camera on' : 'Ready to scan'}</div>
          <p className="mt-1.5 max-w-xs text-[12px] leading-relaxed text-[#9EACC0]">Scan the worker’s ID card, gate pass or visitor pass with the QR scanner{method === 'QR scan' ? ' or the camera' : ''}, or type the ID below.</p>
          {method === 'QR scan' && !cameraOpen && (
            <Button type="button" variant="secondary" size="sm" icon={<Camera size={14} />} disabled={disabled} onClick={openCamera} className="mt-3 border-white/12 bg-white/[0.05] text-[#DCE4EF] hover:bg-white/[0.09]">Scan with camera</Button>
          )}
          {cameraNote && !cameraOpen && <p className="mt-2 max-w-sm text-[11.5px] leading-relaxed text-[#F5B69E]" role="status">{cameraNote}</p>}
          <form
            className="mt-4 flex w-full flex-col gap-2 sm:flex-row"
            onSubmit={(event) => { event.preventDefault(); onScan() }}
          >
            <div className="relative flex-1">
              <ScanLine size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8DB9F0]" />
              <input
                ref={inputRef}
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                onKeyDown={onKeyDown}
                placeholder="Scan or type ID, e.g. WRK-08421"
                aria-label="Scan or type credential ID"
                className="h-12 w-full rounded-xl border border-white/15 bg-[#0a101a]/80 pl-10 pr-3 font-mono text-[14px] font-bold uppercase tracking-wide text-white outline-none placeholder:font-sans placeholder:font-medium placeholder:normal-case placeholder:tracking-normal placeholder:text-[#64748B] focus:border-[#8DB9F0]/60 focus:ring-2 focus:ring-[#8DB9F0]/20"
                autoComplete="off"
                autoFocus
                spellCheck={false}
                disabled={disabled}
              />
            </div>
            <Button type="submit" variant="primary" size="lg" loading={scanning} disabled={disabled || !code.trim()} icon={<ScanLine size={16} />} className="h-12 shrink-0 px-5">Scan</Button>
          </form>
          <button type="button" onClick={() => setManualFallback(true)} className="mt-3 text-[11px] font-bold text-[#9EACC0] underline-offset-2 hover:text-[#F5B69E] hover:underline">Manual fallback — enter ID without camera</button>
        </div>
      ) : (
        <div className="mx-auto max-w-md">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl border border-[#8DB9F0]/30 bg-[#8DB9F0]/10 text-[#F5B69E]"><IdCard size={17} /></span>
            <div>
              <div className="text-[13px] font-bold text-white">Manual credential entry</div>
              <div className="text-[11px] text-[#9EACC0]">Use this when the QR code is damaged or the camera is unavailable.</div>
            </div>
          </div>
          <form
            className="mt-4 space-y-2.5"
            onSubmit={(event) => { event.preventDefault(); onScan() }}
          >
            <label htmlFor="manual-credential" className="block text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8FA0B8]">Worker ID / pass / visitor / vehicle code</label>
            <input
              id="manual-credential"
              ref={inputRef}
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              onKeyDown={onKeyDown}
              placeholder="WRK-08421"
              className="h-14 w-full rounded-xl border border-white/15 bg-[#0a101a]/80 px-4 font-mono text-[20px] font-bold uppercase tracking-[0.06em] text-white outline-none placeholder:text-[#475569] focus:border-[#8DB9F0]/60 focus:ring-2 focus:ring-[#8DB9F0]/20"
              autoComplete="off"
              autoFocus
              spellCheck={false}
              disabled={disabled}
            />
            <div className="flex gap-2">
              <Button type="submit" variant="primary" size="lg" loading={scanning} disabled={disabled || !code.trim()} icon={<ScanLine size={16} />} className="h-12 flex-1">Look up credential</Button>
              <Button type="button" variant="secondary" size="lg" className="h-12 border-white/12 bg-white/[0.05] text-[#DCE4EF] hover:bg-white/[0.09]" onClick={() => { setManualFallback(false); setCode('') }}>Back to QR</Button>
            </div>
          </form>
        </div>
      )}

      {/* Demo credentials */}
      {showDemoCodes && <div className="mt-6 border-t border-white/10 pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#8FA0B8]">Try these credentials</span>
          <span className="text-[10px] text-[#64748B]">Click to scan instantly</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {DEMO_CODES.map((item) => (
            <button
              key={item.code}
              type="button"
              disabled={scanning || disabled}
              onClick={() => onPick(item.code)}
              className="group inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-left transition-colors hover:border-[#8DB9F0]/40 hover:bg-white/[0.08] disabled:opacity-50"
            >
              <span className="font-mono text-[10.5px] font-bold text-[#F5B69E]">{item.code}</span>
              <span className="text-[10px] font-medium text-[#8FA0B8]">{item.hint}</span>
            </button>
          ))}
        </div>
      </div>}
    </div>
  )
}

function ScanResultPanel({
  scan, gate, isInsideNow, eligible, checks, workerPhoto, acting, logging, onConfirm, onLogDenied, onClear, manualFallback,
}: {
  scan: GateScan
  gate: string
  isInsideNow: boolean
  eligible: boolean
  checks: Array<{ label: string; value: string; verified: boolean }>
  workerPhoto?: GateScan['worker']
  acting: boolean
  logging: boolean
  onConfirm: () => void
  onLogDenied: () => void
  onClear: () => void
  manualFallback: boolean
}) {
  const meta = workerPhoto?.meta ?? {}
  const photoSrc = usePhotoSrc(scan.kind === 'worker' && scan.id ? photoPath('worker', scan.id, scan.photoTag) : null)
  return (
    <div className="animate-fade-in" aria-live="polite">
      <div className={cn('overflow-hidden rounded-2xl border', eligible ? 'border-[#20A779]/35 bg-[#0b1f1a]/50' : 'border-[#D94B4B]/40 bg-[#251014]/60')}>
        {/* Status strip */}
        <div className={cn('flex flex-wrap items-center gap-2 border-b px-4 py-2.5', eligible ? 'border-[#20A779]/25 bg-[#20A779]/10' : 'border-[#D94B4B]/25 bg-[#D94B4B]/10')}>
          {eligible ? <CheckCircle2 size={16} className="text-[#4FD1A5]" /> : <ShieldAlert size={16} className="text-[#F38B8B]" />}
          <span className={cn('text-[11px] font-extrabold uppercase tracking-[0.16em]', eligible ? 'text-[#6fe0bb]' : 'text-[#F3A1A1]')}>
            {eligible ? `${kindLabel(scan.kind)} recognised · ready for ${scan.suggestedDirection === 'IN' ? 'entry' : 'exit'}` : 'Access denied'}
          </span>
          <span className="ml-auto rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#C7D1E0]">{kindLabel(scan.kind)}</span>
        </div>

        {/* Identity */}
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
          <div className="mx-auto w-28 shrink-0 sm:mx-0">
            {scan.kind === 'worker' ? (
              <div className="overflow-hidden rounded-2xl border-2 border-white/15 bg-[#16243A] shadow-[0_16px_36px_-18px_rgba(0,0,0,.8)]">
                <WorkerPortrait name={scan.name ?? scan.code} code={scan.code} photoUrl={photoSrc} className="aspect-[4/5] w-full" rounded="xl" />
              </div>
            ) : (
              <div className={cn('grid aspect-[4/5] w-full place-items-center rounded-2xl border-2', eligible ? 'border-[#8DB9F0]/30 bg-[#8DB9F0]/10 text-[#F5B69E]' : 'border-[#D94B4B]/30 bg-[#D94B4B]/10 text-[#F38B8B]')}>
                {scan.kind === 'vehicle' ? <DoorOpen size={40} strokeWidth={1.4} /> : scan.kind === 'unknown' ? <ShieldAlert size={40} strokeWidth={1.4} /> : <IdCard size={40} strokeWidth={1.4} />}
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <div className="font-mono text-[11.5px] font-bold tracking-[0.08em] text-[#F5B69E]">{scan.code || 'NO CODE'}</div>
            <h2 className="mt-1 font-display text-[24px] font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[28px]">{scan.name ?? 'Unregistered credential'}</h2>
            <p className="mt-1 text-[12.5px] text-[#A9B7CB]">{scan.subtitle ?? 'No matching worker, pass, visitor or vehicle record'}</p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              {scan.status && <span className="rounded-lg border border-white/12 bg-white/[0.05] px-2 py-1 text-[10.5px] font-bold text-[#E7ECF4]">Status · {scan.status}</span>}
              {scan.idCard?.rejected && <span className="rounded-lg border border-[#F38B8B]/40 bg-[#D94B4B]/20 px-2 py-1 text-[10.5px] font-bold text-[#FCC5C5]">ID card rejected{scan.idCard.reason ? ` · ${scan.idCard.reason}` : ''}</span>}
              {scan.kind === 'worker' && Boolean(meta.bloodGroup) && <span className="rounded-lg border border-white/12 bg-white/[0.05] px-2 py-1 text-[10.5px] font-bold text-[#E7ECF4]">Blood {String(meta.bloodGroup)}</span>}
              {scan.kind === 'worker' && workerPhoto?.trade && <span className="rounded-lg border border-white/12 bg-white/[0.05] px-2 py-1 text-[10.5px] font-bold text-[#E7ECF4]">{workerPhoto.trade}</span>}
              {scan.record?.owner && <span className="rounded-lg border border-white/12 bg-white/[0.05] px-2 py-1 text-[10.5px] font-bold text-[#E7ECF4]">{scan.record.owner}</span>}
            </div>
          </div>
        </div>

        {/* Checks */}
        <div className="grid gap-2 border-t border-white/10 px-4 py-3.5 sm:grid-cols-3 sm:px-5">
          {checks.map((check) => (
            <div key={check.label} className={cn('flex items-start gap-2.5 rounded-xl border px-3 py-2.5', check.verified ? 'border-[#20A779]/25 bg-[#20A779]/[0.07]' : 'border-[#D94B4B]/30 bg-[#D94B4B]/[0.08]')}>
              <span className={cn('mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg', check.verified ? 'bg-[#20A779]/20 text-[#6fe0bb]' : 'bg-[#D94B4B]/20 text-[#F38B8B]')}>
                {check.verified ? <BadgeCheck size={14} /> : <XCircle size={14} />}
              </span>
              <div className="min-w-0">
                <div className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-[#8FA0B8]">{check.label}</div>
                <div className={cn('mt-0.5 text-[11.5px] font-semibold leading-snug', check.verified ? 'text-[#D7E0EC]' : 'text-[#F3A1A1]')}>{check.value}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Message */}
        <div className={cn('mx-4 mb-4 rounded-xl border px-3.5 py-2.5 text-[12px] font-medium leading-relaxed sm:mx-5', eligible ? 'border-white/10 bg-white/[0.04] text-[#D7E0EC]' : 'border-[#D94B4B]/30 bg-[#D94B4B]/10 text-[#F3A1A1]')}>
          {scan.message}
        </div>
      </div>

      {/* Actions */}
      <div className="mt-4">
        {eligible && scan.suggestedDirection ? (
          <>
            <button
              type="button"
              onClick={onConfirm}
              disabled={acting || logging}
              className={cn(
                'group relative flex h-16 w-full items-center justify-center gap-3 overflow-hidden rounded-2xl text-[17px] font-extrabold tracking-tight transition-all active:scale-[0.99] disabled:opacity-60',
                isInsideNow
                  ? 'bg-gradient-to-r from-[#2f73c4] to-[#4f97e6] text-white shadow-[0_18px_40px_-16px_rgba(79,151,230,.65)] hover:brightness-105'
                  : 'bg-gradient-to-r from-[#6EA3E6] to-[#A9CCF7] text-[#101827] shadow-[0_18px_40px_-16px_rgba(141,185,240,.65)] hover:brightness-105',
              )}
            >
              {acting ? <Loader2 size={22} className="animate-spin" /> : scan.suggestedDirection === 'IN' ? <LogIn size={22} /> : <LogOut size={22} />}
              {acting ? 'Recording movement…' : scan.suggestedDirection === 'IN' ? `Confirm entry at ${gate}` : `Confirm exit at ${gate}`}
              <span className="rounded-lg bg-black/15 px-2 py-0.5 font-mono text-[10.5px] font-bold tracking-wide">{scan.code}</span>
            </button>
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-[10.5px] font-semibold text-[#8FA0B8]">
              <span className="inline-flex items-center gap-1"><ShieldCheck size={12} className="text-[#4FD1A5]" />{manualFallback ? 'Manual entry' : 'Credential verified'}</span>
              <span>·</span>
              <span>Movement is recorded against {gate} and written to the audit trail</span>
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="danger" size="lg" loading={logging} icon={<ShieldAlert size={16} />} onClick={onLogDenied} className="h-12 flex-1">
              {logging ? 'Logging denied attempt…' : 'Log denied attempt'}
            </Button>
            <span className="flex-1 self-center text-[11px] leading-snug text-[#9EACC0]">Recorded in the gate register as denied. No access is granted.</span>
          </div>
        )}
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <button type="button" onClick={onClear} disabled={acting || logging} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-bold text-[#9EACC0] transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-50">
            <XCircle size={13} />Cancel &amp; clear (Esc)
          </button>
          <span className="inline-flex items-center gap-1.5 text-[10.5px] text-[#64748B]"><Clock3 size={11} />{formatTime(new Date().toISOString())}</span>
        </div>
      </div>
    </div>
  )
}

function SuccessPanel({ outcome, onNext }: { outcome: Extract<Outcome, { kind: 'success' }>; onNext: () => void }) {
  const { event, scan } = outcome
  const inbound = event.direction === 'IN'
  return (
    <div className="animate-scale-in rounded-2xl border border-[#20A779]/35 bg-[#0b1f1a]/60 p-5 text-center sm:p-7" role="status" aria-live="assertive">
      <div className={cn('mx-auto grid size-20 place-items-center rounded-[1.6rem] border-2', inbound ? 'border-[#20A779]/50 bg-[#20A779]/15 text-[#6fe0bb]' : 'border-[#4F97E6]/50 bg-[#4F97E6]/15 text-[#93C5FD]')}>
        {inbound ? <LogIn size={38} strokeWidth={1.8} /> : <LogOut size={38} strokeWidth={1.8} />}
      </div>
      <div className="mt-4 text-[11px] font-extrabold uppercase tracking-[0.22em] text-[#6fe0bb]">{inbound ? 'Entry granted' : 'Exit recorded'}</div>
      <h2 className="mt-1.5 font-display text-[30px] font-semibold leading-tight tracking-[-0.03em] text-white sm:text-[36px]">{event.name ?? scan.name ?? scan.code}</h2>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        <span className="rounded-lg border border-[#8DB9F0]/30 bg-[#8DB9F0]/10 px-2.5 py-1 font-mono text-[11.5px] font-bold text-[#F5B69E]">{event.code}</span>
        <span className="rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11px] font-bold text-[#D7E0EC]">{event.direction === 'IN' ? 'IN' : 'OUT'} · {event.gate}</span>
        <span className="rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11px] font-bold text-[#D7E0EC]">{event.method}</span>
      </div>
      <p className="mx-auto mt-3 max-w-md text-[12px] leading-relaxed text-[#A9B7CB]">{event.detail}</p>
      <div className="mt-4 inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-[11.5px] font-semibold text-[#D7E0EC]">
        <Clock3 size={13} className="text-[#F5B69E]" />
        {new Date(event.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} · {scan.name ?? event.name} is now {inbound ? 'inside site' : 'outside site'}
      </div>
      <div className="mt-6">
        <Button variant="primary" size="lg" onClick={onNext} icon={<ScanLine size={17} />} className="h-12 w-full sm:w-auto sm:px-8" autoFocus>Scan next credential</Button>
      </div>
      <div className="mt-3 text-[10.5px] text-[#64748B]">The gate register, workforce status and dashboards have been updated.</div>
    </div>
  )
}

function DeniedPanel({ outcome, code, onNext }: { outcome: Extract<Outcome, { kind: 'denied' }>; code: string; onNext: () => void }) {
  return (
    <div className="animate-scale-in rounded-2xl border border-[#D94B4B]/40 bg-[#251014]/60 p-5 text-center sm:p-7" role="alert">
      <div className="mx-auto grid size-20 place-items-center rounded-[1.6rem] border-2 border-[#D94B4B]/50 bg-[#D94B4B]/15 text-[#F38B8B]">
        <ShieldAlert size={38} strokeWidth={1.8} />
      </div>
      <div className="mt-4 text-[11px] font-extrabold uppercase tracking-[0.22em] text-[#F3A1A1]">Access denied · attempt logged</div>
      <h2 className="mt-1.5 font-display text-[28px] font-semibold leading-tight tracking-[-0.03em] text-white sm:text-[32px]">Do not admit</h2>
      <div className="mt-2 inline-flex items-center gap-2 rounded-lg border border-[#D94B4B]/30 bg-[#D94B4B]/10 px-2.5 py-1 font-mono text-[11.5px] font-bold text-[#F3A1A1]">{code || 'UNKNOWN'}</div>
      <p className="mx-auto mt-3 max-w-md text-[12.5px] leading-relaxed text-[#E3B8B8]">{outcome.message}</p>
      <p className="mx-auto mt-2 max-w-md text-[11px] leading-relaxed text-[#9EACC0]">Escalate to the gate supervisor or security control room. The denied attempt is now visible in the gate register and audit logs.</p>
      <div className="mt-6">
        <Button variant="primary" size="lg" onClick={onNext} icon={<ScanLine size={17} />} className="h-12 w-full sm:w-auto sm:px-8" autoFocus>Scan next credential</Button>
      </div>
    </div>
  )
}
