import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDownLeft, ArrowLeft, ArrowUpRight, Camera, Clock3, DoorOpen, IdCard, LogIn, LogOut, QrCode as QrIcon,
  ScanLine, ShieldAlert, ShieldCheck, XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { useApp } from '../lib/app-context'
import { ApiError, gateAction, gateScan, getGate } from '../lib/api'
import { useLocalStorageState } from '../lib/hooks'
import type { GateEvent, GateScan } from '../lib/types'
import { cn, formatTime, titleCase } from '../lib/utils'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { InlineAlert, ErrorState, EmptyState } from '../components/ui/states'
import { SegmentedControl, StatPill } from '../components/ui/tabs'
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
  { code: 'WRK-08421', hint: 'Worker, inside' },
  { code: 'WRK-09118', hint: 'Worker, inside' },
  { code: 'WRK-07764', hint: 'Worker, outside' },
  { code: 'GA-001', hint: 'Gate pass' },
  { code: 'VIS-0209', hint: 'Visitor, pending' },
  { code: 'VIS-0214', hint: 'Visitor, approved' },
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
    // A hand scanner types into the focused box, so a desktop keeps it focused. A phone does not: focusing there
    // opens the keyboard over half the screen, and the guard scans with the camera instead.
    if (window.matchMedia('(pointer: coarse)').matches) return
    window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 30)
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
      toast.toast({ title: 'Choose a project first', description: 'Gate entries are recorded against one project. Choose one in the top bar.', variant: 'warning' })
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
      toast.error('Could not read the card', (caught as Error).message)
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
      toast.success(direction === 'IN' ? `${response.event.name ?? scan.name} admitted` : `${response.event.name ?? scan.name} exit recorded`, `${scan.code}, ${direction === 'IN' ? 'entry' : 'exit'} at ${gate} by ${usedMethod}`)
      invalidateGate()
    } catch (caught) {
      const error = caught as ApiError
      if (error instanceof ApiError && error.payload && typeof error.payload === 'object' && 'scan' in error.payload) {
        const nextScan = (error.payload as { scan?: GateScan }).scan
        if (nextScan) setScan(nextScan)
      }
      toast.error('Entry or exit not recorded', error.message)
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
      setOutcome({ kind: 'denied', message: scan?.message ?? 'Not allowed. This card is not registered for the active project.', logged: true })
      toast.toast({ title: 'Refused entry recorded', description: `${targetCode} at ${gate} is recorded in the gate register.`, variant: 'warning' })
      invalidateGate()
    } catch (caught) {
      toast.error('Could not record the refused entry', (caught as Error).message)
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
    <div data-theme="dark" className="space-y-4 rounded-xl bg-canvas p-4 text-ink sm:p-5">
      <PageHeader
        title="Gate terminal"
        description={readOnlyScope ? 'Check people and vehicles in and out at the gate.' : `${activeProject?.name ?? 'Active project'}. Record entries, exits and refused entries at the gate.`}
        actions={
          <>
            <Button variant="secondary" size="md" icon={<ArrowLeft size={14} />} onClick={() => navigate('gate-dashboard')}>Gate control room</Button>
            <Button variant="secondary" size="md" icon={<QrIcon size={14} />} onClick={() => navigate('worker-registration')}>Register worker</Button>
          </>
        }
      />

      {readOnlyScope && (
        <InlineAlert tone="warning" title="Choose a project first">
          Gate entries are recorded against one project. Pick the project this gate belongs to.
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.slice(0, 3).map((project) => (
              <Button key={project.id} size="md" variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>
            ))}
          </div>
        </InlineAlert>
      )}

      <div className="grid gap-4 xl:grid-cols-12">
        {/* Terminal */}
        <section className="surface overflow-hidden xl:col-span-7" aria-label="Gate scan terminal">
          {/* Terminal header */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
            <span className="inline-flex items-center gap-2 text-label font-semibold text-ink">
              <SignMark tone={readOnlyScope ? 'warning' : 'success'} size={12} />
              {readOnlyScope ? 'Choose a project' : 'Terminal online'}
            </span>
            <span className="hidden text-label text-ink-2 sm:inline">{activeProject ? `${activeProject.code}, ${activeProject.location}` : 'All sites'}</span>
            <span className="tabular ml-auto font-display text-title font-bold text-ink" aria-label="Terminal clock">
              {clock.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
            </span>
            <span className="hidden text-label text-ink-2 sm:inline">{clock.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line bg-surface-2 px-4 py-3 sm:px-5">
            <label className="flex items-center gap-2 text-label font-semibold text-ink-2">
              Gate
              <select
                value={gate}
                onChange={(event) => { setGate(event.target.value); reset() }}
                className="field h-10 w-auto py-0 font-semibold"
                aria-label="Select gate"
              >
                {gates.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-label font-semibold text-ink-2">How</span>
              <SegmentedControl<Method>
                size="lg"
                value={method}
                onChange={(next) => { setMethod(next); reset() }}
                options={[{ value: 'QR scan', label: 'QR' }, { value: 'ID card', label: 'ID' }, { value: 'Manual entry', label: 'Typed' }, { value: 'ANPR', label: 'Plate' }]}
              />
            </div>
            <span className="inline-flex items-center gap-1.5 text-label text-ink-2 sm:ml-auto" title={cameraSupport && cameraSupport !== 'yes' ? CAMERA_SUPPORT_MESSAGE[cameraSupport] : undefined}><Camera size={14} className="text-ink-3" />{cameraSupport === 'yes' ? 'Camera scanning available' : 'Use a QR scanner or type the ID'}</span>
          </div>

          <div className="p-4 sm:p-5">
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

            {/* Scanner input bar: visible while reviewing a scan */}
            {scan && (
              <form
                className="mt-4 flex flex-col gap-2 sm:flex-row"
                onSubmit={(event) => { event.preventDefault(); const value = code.trim(); if (value) void runScan(value) }}
              >
                <div className="relative flex-1">
                  <ScanLine size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                  <input
                    ref={inputRef}
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder="Scan the next card or type the ID"
                    aria-label="Scan or type credential ID"
                    className="field h-12 w-full pl-10 font-mono font-bold"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                <Button type="submit" variant="primary" size="lg" loading={scanning} icon={<ScanLine size={16} />} disabled={!code.trim() || readOnlyScope} className="shrink-0">Scan card</Button>
              </form>
            )}
          </div>
        </section>

        {/* Side column */}
        <aside className="space-y-4 xl:col-span-5">
          <section className="grid grid-cols-2 gap-3" aria-label="Today at the gate">
            <StatPill label="Entries today" value={stats?.entriesToday ?? '—'} tone="success" />
            <StatPill label="Exits today" value={stats?.exitsToday ?? '—'} tone="info" />
            <StatPill label="Refused today" value={stats?.deniedToday ?? '—'} tone="critical" />
            <StatPill label="Workers inside" value={stats ? `${stats.insideWorkers} of ${stats.totalWorkforce}` : '—'} />
          </section>

          {gateQuery.isError && !data && <ErrorState compact message={(gateQuery.error as Error).message} onRetry={() => { void gateQuery.refetch() }} />}

          <section className="surface overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
              <h2 className="font-display text-title font-semibold text-ink">Recent movements</h2>
              <Badge tone="neutral">{recent.length} shown</Badge>
            </div>
            {recent.length === 0 ? (
              <EmptyState title="No movements yet" description="Scan a card to record the first entry or exit." className="py-8" />
            ) : (
              <ul className="max-h-[360px] divide-y divide-line-soft overflow-y-auto muted-scroll">
                {recent.map((event) => (
                  <li key={event.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="shrink-0" role="img" aria-label={event.result === 'Denied' ? 'Refused' : event.direction === 'IN' ? 'Entry' : 'Exit'}>
                      {event.result === 'Denied' ? <XCircle size={20} className="text-critical" /> : event.direction === 'IN' ? <ArrowDownLeft size={20} className="text-success" /> : <ArrowUpRight size={20} className="text-ink-2" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-ui font-semibold text-ink">{event.name || titleCase(event.kind)}</span>
                        <span className="hidden shrink-0 font-mono text-meta font-semibold text-ink-3 sm:inline">{event.code}</span>
                      </div>
                      <div className="truncate text-meta text-ink-3">{event.result === 'Denied' ? 'Refused. ' : ''}{event.direction === 'IN' ? 'In' : 'Out'} at {event.gate} by {event.method}{event.result === 'Denied' ? `. ${event.detail}` : ''}</div>
                    </div>
                    <span className="tabular shrink-0 text-meta font-semibold text-ink-3">{formatTime(event.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line-soft bg-surface-2 px-4 py-2.5 text-meta text-ink-3">Entries and exits update worker status on every dashboard and report.</div>
          </section>

          {canOperate === false && data && !readOnlyScope && (
            <InlineAlert tone="warning" title="You can look up cards but not record entries">Your role ({titleCase(data.role)}) can scan cards but cannot record gate movements.</InlineAlert>
          )}
        </aside>
      </div>
    </div>
  )
}

/** The verdict: a big sign, plain words and the reason. It is the first thing the guard reads. */
function Verdict({ tone, title, reason }: { tone: 'success' | 'critical' | 'warning'; title: string; reason?: string }) {
  const tint = { success: 'bg-success-soft', critical: 'bg-critical-soft', warning: 'bg-warning-soft' }[tone]
  return (
    <div className={cn('flex flex-col items-center gap-4 px-5 py-6 text-center sm:flex-row sm:text-left', tint)} role={tone === 'critical' ? 'alert' : 'status'}>
      <SignMark tone={tone} size={88} />
      <div className="min-w-0">
        <div className="font-display text-d3 font-bold leading-none text-ink sm:text-d2">{title}</div>
        {reason && <p className="mt-2 text-lead font-medium leading-snug text-ink">{reason}</p>}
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
    <div>
      {!showManual ? (
        <div className="mx-auto flex max-w-md flex-col items-center rounded-xl border-2 border-dashed border-line-strong px-5 py-6 text-center">
          {cameraOpen && !disabled ? (
            <CameraQrScanner onResult={(value) => { setCameraOpen(false); onPick(value) }} onClose={() => setCameraOpen(false)} />
          ) : (
            <div className="relative grid size-32 place-items-center">
              <QrIcon size={72} strokeWidth={1.2} className="text-ink-3" />
              {scanning && <span className="pointer-events-none absolute inset-x-2 top-1/2 h-0.5 bg-action" style={{ animation: 'scan 1.1s ease-in-out infinite' }} />}
            </div>
          )}
          <div className="mt-3 font-display text-title font-semibold text-ink">{scanning ? 'Reading the card…' : cameraOpen ? 'Camera on' : 'Ready to scan'}</div>
          <p className="mt-1.5 max-w-xs text-ui leading-relaxed text-ink-2">Scan the ID card, gate pass or visitor pass with the QR scanner{method === 'QR scan' ? ' or the camera' : ''}, or type the ID below.</p>
          {method === 'QR scan' && !cameraOpen && (
            <Button type="button" variant="secondary" size="lg" icon={<Camera size={16} />} disabled={disabled} onClick={openCamera} className="mt-3">Scan with camera</Button>
          )}
          {cameraNote && !cameraOpen && <p className="mt-2 max-w-sm text-label leading-relaxed text-ink-2" role="status">{cameraNote}</p>}
          <form
            className="mt-4 flex w-full flex-col gap-2 sm:flex-row"
            onSubmit={(event) => { event.preventDefault(); onScan() }}
          >
            <div className="relative flex-1">
              <ScanLine size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                ref={inputRef}
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                onKeyDown={onKeyDown}
                placeholder="Scan or type the ID"
                aria-label="Scan or type credential ID"
                className="field h-12 w-full pl-10 font-mono font-bold"
                autoComplete="off"
                spellCheck={false}
                disabled={disabled}
              />
            </div>
            <Button type="submit" variant="primary" size="lg" loading={scanning} disabled={disabled || !code.trim()} icon={<ScanLine size={16} />} className="shrink-0 px-5">Scan</Button>
          </form>
          <Button type="button" variant="ghost" size="md" onClick={() => setManualFallback(true)} className="mt-3">Type the ID without the camera</Button>
        </div>
      ) : (
        <div className="mx-auto max-w-md">
          <div className="flex items-start gap-3">
            <IdCard size={22} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
            <div>
              <div className="font-display text-title font-semibold text-ink">Type the ID</div>
              <div className="text-label text-ink-2">Use this when the QR code is damaged or the camera is not working.</div>
            </div>
          </div>
          <form
            className="mt-4 space-y-3"
            onSubmit={(event) => { event.preventDefault(); onScan() }}
          >
            <label htmlFor="manual-credential" className="label">Worker ID, pass, visitor or vehicle code</label>
            <input
              id="manual-credential"
              ref={inputRef}
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              onKeyDown={onKeyDown}
              placeholder="WRK-08421"
              className="field h-14 w-full px-4 font-mono text-h3 font-bold"
              autoComplete="off"
              autoFocus
              spellCheck={false}
              disabled={disabled}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" size="lg" loading={scanning} disabled={disabled || !code.trim()} icon={<ScanLine size={16} />} className="flex-1">Look up card</Button>
              <Button type="button" variant="secondary" size="lg" onClick={() => { setManualFallback(false); setCode('') }}>Back to scanning</Button>
            </div>
          </form>
        </div>
      )}

      {/* Sample credentials */}
      {showDemoCodes && <div className="mt-6 border-t border-line pt-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-label font-semibold text-ink-2">Try these sample cards</span>
          <span className="text-meta text-ink-3">Press one to scan it</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {DEMO_CODES.map((item) => (
            <button
              key={item.code}
              type="button"
              disabled={scanning || disabled}
              onClick={() => onPick(item.code)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-left transition-colors hover:bg-surface-3 disabled:opacity-50"
            >
              <span className="font-mono text-label font-bold text-ink">{item.code}</span>
              <span className="text-meta font-medium text-ink-3">{item.hint}</span>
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
  const notice = eligible ? scan.notice : ''
  const direction = scan.suggestedDirection === 'OUT' ? 'out' : 'in'
  return (
    <div aria-live="polite">
      <div className="overflow-hidden rounded-xl border border-line">
        {/* Verdict */}
        {eligible
          ? notice
            ? <Verdict tone="warning" title={`Allowed ${direction}, with a warning`} reason={notice} />
            : <Verdict tone="success" title={`Allowed ${direction}`} reason={scan.message || `${kindLabel(scan.kind)} recognised. Ready to record ${direction === 'in' ? 'entry' : 'exit'}.`} />
          : <Verdict tone="critical" title="Stop: not allowed" reason={scan.message || 'This card is not valid for this site.'} />}

        {/* Identity */}
        <div className="flex flex-col gap-4 border-t border-line p-4 sm:flex-row sm:items-center sm:p-5">
          <div className="mx-auto w-28 shrink-0 sm:mx-0">
            {scan.kind === 'worker' ? (
              <div className="overflow-hidden rounded-xl border border-line-strong">
                <WorkerPortrait name={scan.name ?? scan.code} code={scan.code} photoUrl={photoSrc} className="aspect-[4/5] w-full" rounded="xl" />
              </div>
            ) : (
              <div className="grid aspect-[4/5] w-full place-items-center rounded-xl border border-line-strong bg-surface-2 text-ink-3">
                {scan.kind === 'vehicle' ? <DoorOpen size={40} strokeWidth={1.4} /> : scan.kind === 'unknown' ? <ShieldAlert size={40} strokeWidth={1.4} /> : <IdCard size={40} strokeWidth={1.4} />}
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <div className="font-mono text-label font-bold text-ink-2">{scan.code || 'No code'}</div>
            <h2 className="mt-1 font-display text-h2 font-bold leading-tight text-ink sm:text-h1">{scan.name ?? 'Unregistered card'}</h2>
            <p className="mt-1 text-body text-ink-2">{scan.subtitle ?? 'No matching worker, pass, visitor or vehicle record'}</p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <Badge tone="neutral">{kindLabel(scan.kind)}</Badge>
              {scan.status && <Badge tone="neutral">Status: {scan.status}</Badge>}
              {scan.idCard?.rejected && <Badge tone="critical">ID card rejected{scan.idCard.reason ? `: ${scan.idCard.reason}` : ''}</Badge>}
              {scan.kind === 'worker' && Boolean(meta.bloodGroup) && <Badge tone="neutral">Blood group {String(meta.bloodGroup)}</Badge>}
              {scan.kind === 'worker' && workerPhoto?.trade && <Badge tone="neutral">{workerPhoto.trade}</Badge>}
              {scan.record?.owner && <Badge tone="neutral">{scan.record.owner}</Badge>}
            </div>
          </div>
        </div>

        {/* Checks */}
        {checks.length > 0 && (
          <ul className="grid divide-y divide-line-soft border-t border-line bg-surface-2 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {checks.map((check) => (
              <li key={check.label} className="flex items-start gap-2.5 px-4 py-3">
                <SignMark tone={check.verified ? 'success' : 'critical'} size={16} className="mt-1" />
                <div className="min-w-0">
                  <div className="text-meta font-semibold text-ink-3">{check.label}</div>
                  <div className="mt-0.5 text-ui font-semibold leading-snug text-ink">{check.value}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Actions */}
      <div className="mt-4">
        {eligible && scan.suggestedDirection ? (
          <>
            <Button
              type="button"
              variant="primary"
              size="lg"
              onClick={onConfirm}
              disabled={acting || logging}
              loading={acting}
              icon={scan.suggestedDirection === 'IN' ? <LogIn size={22} /> : <LogOut size={22} />}
              className="h-16 w-full text-title"
            >
              {acting ? 'Recording…' : scan.suggestedDirection === 'IN' ? `Record entry at ${gate}` : `Record exit at ${gate}`}
            </Button>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-label text-ink-2">
              <span className="inline-flex items-center gap-1.5"><ShieldCheck size={14} className="text-success" />{manualFallback ? 'Typed by hand' : 'Card checked'}</span>
              <span>{isInsideNow ? 'The worker is inside now.' : 'The movement is saved in the gate register.'}</span>
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button variant="danger" size="lg" loading={logging} icon={<ShieldAlert size={16} />} onClick={onLogDenied} className="flex-1">
              {logging ? 'Saving…' : 'Record refused entry'}
            </Button>
            <span className="flex-1 text-label leading-snug text-ink-2">The refusal is saved in the gate register. No access is given.</span>
          </div>
        )}
        <div className="mt-3 flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="md" onClick={onClear} disabled={acting || logging} icon={<XCircle size={14} />}>Cancel and clear</Button>
          <span className="inline-flex items-center gap-1.5 text-meta text-ink-3"><Clock3 size={13} />{formatTime(new Date().toISOString())}</span>
        </div>
      </div>
    </div>
  )
}

function SuccessPanel({ outcome, onNext }: { outcome: Extract<Outcome, { kind: 'success' }>; onNext: () => void }) {
  const { event, scan } = outcome
  const inbound = event.direction === 'IN'
  return (
    <div className="animate-scale-in overflow-hidden rounded-xl border border-line text-center" role="status" aria-live="assertive">
      <Verdict tone="success" title={inbound ? 'Allowed in' : 'Allowed out'} reason={inbound ? 'Entry recorded.' : 'Exit recorded.'} />
      <div className="p-5 sm:p-7">
        <h2 className="font-display text-h2 font-bold leading-tight text-ink sm:text-h1">{event.name ?? scan.name ?? scan.code}</h2>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <Badge tone="neutral"><span className="font-mono">{event.code}</span></Badge>
          <Badge tone="neutral">{inbound ? 'In' : 'Out'} at {event.gate}</Badge>
          <Badge tone="neutral">{event.method}</Badge>
        </div>
        {event.detail && <p className="mx-auto mt-3 max-w-md text-ui leading-relaxed text-ink-2">{event.detail}</p>}
        <div className="mt-3 inline-flex items-center gap-2 text-label font-semibold text-ink-2">
          <Clock3 size={14} className="text-ink-3" />
          {new Date(event.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}, {scan.name ?? event.name} is now {inbound ? 'inside the site' : 'outside the site'}
        </div>
        <div className="mt-6">
          <Button variant="primary" size="lg" onClick={onNext} icon={<ScanLine size={17} />} className="w-full sm:w-auto sm:px-8" autoFocus>Scan next card</Button>
        </div>
        <div className="mt-3 text-meta text-ink-3">The gate register, workforce status and dashboards are updated.</div>
      </div>
    </div>
  )
}

function DeniedPanel({ outcome, code, onNext }: { outcome: Extract<Outcome, { kind: 'denied' }>; code: string; onNext: () => void }) {
  return (
    <div className="animate-scale-in overflow-hidden rounded-xl border border-line text-center" role="alert">
      <Verdict tone="critical" title="Stop: not allowed" reason={outcome.message} />
      <div className="p-5 sm:p-7">
        <div className="inline-flex items-center rounded-sm bg-surface-3 px-2.5 py-1 font-mono text-label font-bold text-ink">{code || 'Unknown card'}</div>
        <p className="mx-auto mt-3 max-w-md text-ui leading-relaxed text-ink-2">The refusal is saved in the gate register. Tell the gate supervisor or the security control room.</p>
        <div className="mt-6">
          <Button variant="primary" size="lg" onClick={onNext} icon={<ScanLine size={17} />} className="w-full sm:w-auto sm:px-8" autoFocus>Scan next card</Button>
        </div>
      </div>
    </div>
  )
}
