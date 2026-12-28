import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, Camera, Check, LocateFixed, LogIn, LogOut, MapPin, ShieldAlert, Users, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useApp } from '../lib/app-context'
import { ApiError, gateAction, gateScan, getGate } from '../lib/api'
import { useLocalStorageState, useMediaQuery } from '../lib/hooks'
import type { GateEvent, GateScan } from '../lib/types'
import { cn, formatDate, formatTime } from '../lib/utils'
import { KpiStrip, SafetySign, type KpiItem } from '../components/ui/kpi'
import { Button, PageHeader, Panel, RefreshButton, SignMark } from '../components/ui/primitives'
import { ErrorState, InlineAlert } from '../components/ui/states'
import { SegmentedControl } from '../components/ui/tabs'
import { WorkerPortrait } from '../components/brand/WorkerPortrait'
import { CameraQrScanner } from '../components/idcards/CameraQrScanner'
import { RowsSkeleton } from '../components/workforce/list'
import { CAMERA_SUPPORT_MESSAGE, cameraScanSupport, type CameraScanSupport } from '../lib/camera-scan'
import { distanceM, getCurrentGpsReading, isFreshReading } from '../lib/gate-location'
import type { GateGpsReading } from '../lib/types'
import { photoPath, usePhotoSrc } from '../lib/id-cards'

/** How the card was read. It is saved with every movement in the gate register. */
type Method = 'QR scan' | 'Manual entry' | 'ID card' | 'ANPR'

type Outcome =
  | { kind: 'recorded'; direction: 'IN' | 'OUT'; name: string; code: string }
  | { kind: 'refused'; name?: string; code: string; reason: string }

interface Problem {
  title: string
  message: string
}

const METHODS: Array<{ value: Method; label: string }> = [
  { value: 'QR scan', label: 'QR' },
  { value: 'ID card', label: 'ID' },
  { value: 'Manual entry', label: 'Typed' },
  { value: 'ANPR', label: 'Plate' },
]

const INPUT_HINT: Record<Method, string> = {
  'QR scan': 'Scan or type the ID',
  'ID card': 'Scan or type the ID',
  'Manual entry': 'Type the ID',
  ANPR: 'Type the number plate',
}

// Cards of the bundled sample site, offered only while that sample site is the one on screen.
const SAMPLE_CARDS: Array<{ code: string; hint: string }> = [
  { code: 'WRK-08421', hint: 'Worker, inside' },
  { code: 'WRK-07764', hint: 'Worker, outside' },
  { code: 'GA-001', hint: 'Gate pass' },
  { code: 'VIS-0209', hint: 'Visitor, not approved' },
  { code: 'VIS-0214', hint: 'Visitor, approved' },
  { code: 'VEH-0341', hint: 'Vehicle' },
  { code: 'UNKNOWN-8841', hint: 'Unknown card' },
]

function kindLabel(kind?: string): string {
  switch (kind) {
    case 'worker': return 'Worker'
    case 'access': return 'Gate pass'
    case 'visitor': return 'Visitor'
    case 'vehicle': return 'Vehicle'
    default: return 'Unknown card'
  }
}

function kindMethod(kind: string | undefined, method: Method): Method {
  if (kind === 'vehicle' && method === 'QR scan') return 'ANPR'
  return method
}

/** Records written by other tools join their parts with dots and dashes; this page uses commas and colons. */
function tidy(value: string): string {
  return value.replace(/\s+·\s+/g, ', ').replace(/\s+[—–]\s+/g, ': ')
}

/** Today's movements show the time; earlier ones add the day. */
function movementTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (date.toDateString() === new Date().toDateString()) return formatTime(value)
  return `${new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' }).format(date)}, ${formatTime(value)}`
}

export function GateTerminalPage() {
  const { projectId, projects, setProjectId } = useApp()
  const queryClient = useQueryClient()
  const [gate, setGate] = useLocalStorageState<string>('sentrava.gateTerminal.gate', '')
  const [gateId, setGateId] = useLocalStorageState<string>('sentrava.gateTerminal.gateId', '')
  const [gps, setGps] = useState<GateGpsReading | null>(null)
  const [scanGps, setScanGps] = useState<GateGpsReading | null>(null)
  const [gpsBusy, setGpsBusy] = useState(false)
  const [gpsError, setGpsError] = useState('')
  const gpsErrorRef = useRef('')
  const [method, setMethod] = useLocalStorageState<Method>('sentrava.gateTerminal.method', 'QR scan')
  const [code, setCode] = useState('')
  const [checked, setChecked] = useState('')
  const [scan, setScan] = useState<GateScan | null>(null)
  const [manualReason, setManualReason] = useState('')
  const [scanning, setScanning] = useState(false)
  const [acting, setActing] = useState(false)
  const [logging, setLogging] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraNote, setCameraNote] = useState('')
  const [cameraSupport, setCameraSupport] = useState<CameraScanSupport | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const scanSeq = useRef(0)
  const fromCamera = useRef(false)
  const wide = useMediaQuery('(min-width: 640px)')
  const touch = useMediaQuery('(pointer: coarse)')
  useEffect(() => { void cameraScanSupport().then(setCameraSupport) }, [])

  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => getGate(signal) })
  const data = gateQuery.data
  const readOnlyScope = projectId === 'all'

  // Administrator-set gates with GPS points win; a site without any keeps the older gate names.
  // With exactly one security gate it is selected automatically and there is nothing to choose.
  const securityGates = useMemo(() => data?.securityGates ?? [], [data])
  const activeSecurityGate = securityGates.find((entry) => entry.id === gateId) ?? securityGates[0] ?? null
  const gates = useMemo(() => {
    const names = (data?.gateLocations ?? []).map((location) => location.name).filter(Boolean)
    return names.length > 0 ? names : ['Main Gate']
  }, [data])
  const activeGate = activeSecurityGate?.name ?? (gates.includes(gate) || (!data && gate) ? gate : gates[0])
  const severalGates = activeSecurityGate ? securityGates.length > 1 : gates.length > 1

  /** Take a fresh GPS reading (reusing one taken moments ago), remembering why it failed when it does. */
  const captureGps = useCallback(async (force = false): Promise<GateGpsReading | null> => {
    if (!force && isFreshReading(gps)) return gps
    setGpsBusy(true)
    setGpsError('')
    gpsErrorRef.current = ''
    try {
      const reading = await getCurrentGpsReading()
      setGps(reading)
      return reading
    } catch (error) {
      const message = (error as Error).message
      setGpsError(message)
      gpsErrorRef.current = message
      return null
    } finally {
      setGpsBusy(false)
    }
  }, [gps])

  const gpsDistanceM = gps && activeSecurityGate
    ? Math.round(distanceM({ lat: activeSecurityGate.lat, lng: activeSecurityGate.lng }, gps))
    : null
  const gpsZoneOk = Boolean(gps && activeSecurityGate && gpsDistanceM !== null && gpsDistanceM <= activeSecurityGate.radiusM && gps.accuracyM <= 75 && isFreshReading(gps))
  const mode = METHODS.some((item) => item.value === method) ? method : 'QR scan'

  const focusInput = useCallback(() => {
    // A hand scanner types into the focused box, so a desktop keeps it focused. A phone does not: focusing there
    // opens the keyboard over half the screen, and the guard scans with the camera instead.
    if (window.matchMedia('(pointer: coarse)').matches) return
    window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 30)
  }, [])

  useEffect(() => { focusInput() }, [focusInput, activeGate])

  const invalidateGate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['gate'] })
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    void queryClient.invalidateQueries({ queryKey: ['overview'] })
    void queryClient.invalidateQueries({ queryKey: ['records'] })
    void queryClient.invalidateQueries({ queryKey: ['audit'] })
  }, [queryClient])

  const clear = useCallback(() => {
    scanSeq.current += 1
    setScan(null)
    setScanGps(null)
    setManualReason('')
    setOutcome(null)
    setProblem(null)
    setCameraNote('')
    setCode('')
    setChecked('')
    setScanning(false)
  }, [])

  const reset = useCallback(() => {
    clear()
    focusInput()
  }, [clear, focusInput])

  const runScan = useCallback(async (raw: string, source: 'typed' | 'camera' = 'typed') => {
    const value = raw.trim()
    if (!value || readOnlyScope) return
    const seq = ++scanSeq.current
    fromCamera.current = source === 'camera'
    setScanning(true)
    setOutcome(null)
    setScan(null)
    setProblem(null)
    setCameraNote('')
    try {
      // A gate with a GPS point needs this device's location before anything is checked; the server
      // makes the final decision, this only avoids opening the camera somewhere it cannot pass.
      let reading: GateGpsReading | undefined
      if (activeSecurityGate) {
        const captured = await captureGps()
        if (seq !== scanSeq.current) return
        if (!captured) {
          setProblem({ title: 'Location needed', message: gpsErrorRef.current || 'Location is needed to scan at this gate. Turn on location on this device and scan again.' })
          focusInput()
          return
        }
        reading = captured
        setScanGps(captured)
      }
      const result = await gateScan({
        code: value, gate: activeGate, direction: 'IN',
        ...(activeSecurityGate?.id ? { gateId: activeSecurityGate.id } : {}),
        ...(reading ? { gps: reading } : {}),
      })
      if (seq !== scanSeq.current) return
      setScan(result)
      setChecked(result.code || value.toUpperCase())
      setCode('')
      inputRef.current?.blur()
    } catch (caught) {
      if (seq !== scanSeq.current) return
      setProblem({ title: 'The card could not be checked', message: `${(caught as Error).message} Scan it again, or type the ID.` })
      focusInput()
    } finally {
      if (seq === scanSeq.current) setScanning(false)
    }
  }, [activeGate, activeSecurityGate, captureGps, focusInput, readOnlyScope])

  const confirmMovement = useCallback(async () => {
    if (!scan?.found || !scan.eligible || !scan.suggestedDirection || acting) return
    const direction = scan.suggestedDirection
    setActing(true)
    setProblem(null)
    try {
      const reading = scanGps ?? gps
      const response = await gateAction({
        code: scan.code, direction, gate: activeGate, method: kindMethod(scan.kind, mode), logDenied: false,
        ...(scan.gateId ? { gateId: scan.gateId } : activeSecurityGate?.id ? { gateId: activeSecurityGate.id } : {}),
        ...(reading ? { gps: reading } : {}),
        ...(mode === 'Manual entry' ? { reason: manualReason.trim() } : {}),
      })
      scanSeq.current += 1
      setOutcome({ kind: 'recorded', direction, name: response.event.name || scan.name || scan.code, code: response.event.code || scan.code })
      invalidateGate()
    } catch (caught) {
      const error = caught as ApiError
      if (error instanceof ApiError && error.payload && typeof error.payload === 'object' && 'scan' in error.payload) {
        const nextScan = (error.payload as { scan?: GateScan }).scan
        if (nextScan) setScan(nextScan)
      }
      setProblem({ title: direction === 'IN' ? 'The entry was not recorded' : 'The exit was not recorded', message: error.message })
      invalidateGate()
    } finally {
      setActing(false)
    }
  }, [acting, activeGate, activeSecurityGate, gps, invalidateGate, manualReason, mode, scan, scanGps])

  const recordRefusal = useCallback(async () => {
    if (logging || readOnlyScope || !scan) return
    const target = (scan.code || checked).trim().toUpperCase()
    if (!target) return
    setLogging(true)
    setProblem(null)
    try {
      const refusalGate = {
        ...(scan.gateId ? { gateId: scan.gateId } : activeSecurityGate?.id ? { gateId: activeSecurityGate.id } : {}),
        ...((scanGps ?? gps) ? { gps: (scanGps ?? gps) as GateGpsReading } : {}),
        ...(mode === 'Manual entry' && manualReason.trim() ? { reason: manualReason.trim() } : {}),
      }
      if (!scan.found) {
        await gateScan({ code: target, logDenied: true, gate: activeGate, direction: 'IN', ...refusalGate })
      } else {
        // The gate action records the refused attempt and then rejects the movement, so its refusal is the expected answer.
        try {
          await gateAction({ code: target, direction: scan.suggestedDirection ?? 'IN', gate: activeGate, method: kindMethod(scan.kind, mode), logDenied: true, ...refusalGate })
        } catch (caught) {
          if (!(caught instanceof ApiError)) throw caught
        }
      }
      scanSeq.current += 1
      setOutcome({ kind: 'refused', name: scan.found ? scan.name : undefined, code: target, reason: scan.message || 'This card is not registered for this project.' })
      invalidateGate()
    } catch (caught) {
      setProblem({ title: 'The refusal was not recorded', message: `${(caught as Error).message} Try again.` })
    } finally {
      setLogging(false)
    }
  }, [activeGate, activeSecurityGate, checked, gps, invalidateGate, logging, manualReason, mode, readOnlyScope, scan, scanGps])

  const canUseCamera = cameraSupport === 'yes'
  const openCamera = useCallback(() => {
    setProblem(null)
    if (canUseCamera) { setCameraNote(''); setCameraOpen(true) }
    else setCameraNote(CAMERA_SUPPORT_MESSAGE[cameraSupport ?? 'no-reader'])
  }, [cameraSupport, canUseCamera])

  /** After a movement is saved: a guard scanning a queue with the phone's camera goes straight back to the camera. */
  const next = useCallback(() => {
    const again = fromCamera.current && canUseCamera && mode === 'QR scan'
    reset()
    if (again) setCameraOpen(true)
  }, [canUseCamera, mode, reset])

  const eligible = Boolean(scan?.found && scan.eligible && scan.suggestedDirection)
  const waiting = Boolean(outcome) || Boolean(scan && !eligible)

  // Escape clears a result even when focus sits on a button.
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

  // A hand scanner types the next card while a refusal or a saved movement is still on screen: the first character
  // brings the scan box back and the rest of the card lands in it. An allowed result waits for the guard's decision.
  useEffect(() => {
    if (!waiting) return
    const onType = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key.length !== 1 || event.key === ' ') return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return
      event.preventDefault()
      flushSync(() => {
        clear()
        setCameraOpen(false)
        setCode(event.key.toUpperCase())
      })
      inputRef.current?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onType)
    return () => window.removeEventListener('keydown', onType)
  }, [clear, waiting])

  const stats = data?.stats
  const recent = useMemo(() => (data?.events ?? []).slice(0, 10), [data])
  const showFigures = Boolean(stats && (stats.entriesToday || stats.exitsToday || stats.deniedToday || stats.insideWorkers))
  const figures: KpiItem[] = stats ? [
    { id: 'in', label: 'Entries today', value: stats.entriesToday, icon: LogIn, tone: 'info' },
    { id: 'out', label: 'Exits today', value: stats.exitsToday, icon: LogOut, tone: 'info' },
    { id: 'refused', label: 'Refused today', value: stats.deniedToday, icon: ShieldAlert, tone: 'critical' },
    { id: 'inside', label: 'Workers on site', value: stats.insideWorkers, icon: Users, tone: 'info' },
  ] : []

  const sampleSite = Boolean(data?.workers.some((worker) => worker.code === SAMPLE_CARDS[0].code))
  const showCameraButton = mode === 'QR scan' && (canUseCamera || touch)
  // On a phone the camera is the scanner, so it gets the main button; at a desk a hand scanner types into the box.
  const cameraFirst = showCameraButton && canUseCamera && touch
  const refresh = <RefreshButton onClick={() => { void gateQuery.refetch() }} busy={gateQuery.isFetching} />
  const pickable = projects.filter((project) => project.id !== 'all')

  return (
    <div className="space-y-6">
      {/* On a phone the title is followed at once by the scanner, so Refresh sits with the movements it refreshes. */}
      <PageHeader title="Gate terminal" actions={wide ? refresh : undefined} />

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        {showFigures && (
          <div className="order-2 min-w-0 xl:order-first xl:col-span-12">
            <KpiStrip items={figures} columns={4} label="Today at the gate" />
          </div>
        )}

        {/* The scanner: an ink panel in both themes, so the verdict reads the same in sun and in shade */}
        <section data-theme="dark" className="order-1 min-w-0 overflow-hidden rounded-2xl border border-line bg-rail text-ink xl:col-span-7" aria-label="Gate scanner">
          {readOnlyScope ? (
            <div className="p-4 sm:p-6">
              <h2 className="text-title font-semibold leading-tight text-ink">Choose a project</h2>
              <p className="mt-1 text-ui text-ink-2">Entries and exits are recorded for one project.</p>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {pickable.map((project) => (
                  <Button key={project.id} type="button" variant="secondary" size="lg" className="h-12 justify-start" onClick={() => setProjectId(project.id)}>{project.name}</Button>
                ))}
              </div>
            </div>
          ) : outcome ? (
            <div role={outcome.kind === 'refused' ? 'alert' : 'status'}>
              {outcome.kind === 'recorded'
                ? <Verdict tone="success" title={outcome.direction === 'IN' ? 'Entry recorded' : 'Exit recorded'} who={outcome.name} code={outcome.code} />
                : <Verdict tone="critical" title="Refusal recorded" who={outcome.name} code={outcome.code} reason={outcome.reason} />}
              <div className="border-t border-line p-4 sm:px-6 sm:py-5">
                <Button type="button" variant="primary" size="lg" onClick={next} autoFocus className="h-14 w-full text-lead">Scan next card</Button>
              </div>
            </div>
          ) : scan ? (
            <ScanResult
              scan={scan}
              code={checked}
              eligible={eligible}
              gate={severalGates ? activeGate : ''}
              problem={problem}
              acting={acting}
              logging={logging}
              manualRequired={mode === 'Manual entry'}
              manualReason={manualReason}
              onManualReasonChange={setManualReason}
              onConfirm={() => void confirmMovement()}
              onRefuse={() => void recordRefusal()}
              onCancel={reset}
            />
          ) : (
            <div className="p-4 sm:p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                {severalGates && (activeSecurityGate ? (
                  <select
                    value={activeSecurityGate.id}
                    onChange={(event) => { setGateId(event.target.value); reset() }}
                    className="field h-12 w-full min-w-0 py-0 font-semibold sm:w-auto"
                    aria-label="Gate"
                  >
                    {securityGates.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                  </select>
                ) : (
                  <select
                    value={activeGate}
                    onChange={(event) => { setGate(event.target.value); reset() }}
                    className="field h-12 w-full min-w-0 py-0 font-semibold sm:w-auto"
                    aria-label="Gate"
                  >
                    {gates.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                ))}
                <div role="group" aria-label="How the card is read" className="min-w-0">
                  <SegmentedControl<Method>
                    size="lg"
                    value={mode}
                    onChange={(value) => { setMethod(value); setCameraOpen(false); reset() }}
                    className="w-full sm:w-auto [&>button]:flex-1 [&>button]:justify-center"
                    options={METHODS}
                  />
                </div>
              </div>

              {activeSecurityGate && (
                <div className="mt-4 flex items-center gap-3 rounded-xl border border-line px-3.5 py-3">
                  <MapPin size={20} className={cn('shrink-0', gpsZoneOk ? 'text-success' : 'text-ink-3')} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className={cn('truncate text-ui font-semibold', gpsZoneOk ? 'text-success' : gps ? 'text-critical' : 'text-ink')}>
                      {!gps
                        ? `${activeSecurityGate.name} · location needed`
                        : gps.accuracyM > 75
                          ? `GPS too weak · ±${Math.round(gps.accuracyM)} m`
                          : !isFreshReading(gps)
                            ? 'Location is out of date'
                            : gpsZoneOk
                              ? `In site zone · ${gpsDistanceM} m from gate`
                              : 'You are out of site zone'}
                    </p>
                    <p className="truncate text-label text-ink-3">
                      {gpsError && !gps
                        ? gpsError
                        : gps
                          ? `${gpsDistanceM ?? '—'} m from ${activeSecurityGate.name} (allowed ${activeSecurityGate.radiusM} m) · GPS ±${Math.round(gps.accuracyM)} m`
                          : `Scanning is allowed within ${activeSecurityGate.radiusM} m of this gate.`}
                    </p>
                  </div>
                  <Button type="button" variant="secondary" size="sm" icon={<LocateFixed size={15} />} loading={gpsBusy} onClick={() => void captureGps(true)}>
                    Update
                  </Button>
                </div>
              )}

              {cameraOpen && mode === 'QR scan' ? (
                <div className="mt-5">
                  <CameraQrScanner onResult={(value) => { setCameraOpen(false); void runScan(value, 'camera') }} onClose={() => { setCameraOpen(false); focusInput() }} />
                </div>
              ) : (
                <>
                  <form className="mt-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); void runScan(code) }}>
                    <input
                      ref={inputRef}
                      value={code}
                      onChange={(event) => setCode(event.target.value.toUpperCase())}
                      placeholder={INPUT_HINT[mode]}
                      aria-label={INPUT_HINT[mode]}
                      className="field h-14 min-w-0 flex-1 px-4 font-mono text-sub font-bold placeholder:font-sans placeholder:font-medium"
                      autoComplete="off"
                      autoCapitalize="characters"
                      enterKeyHint="go"
                      spellCheck={false}
                    />
                    <Button type="submit" variant={cameraFirst ? 'secondary' : 'primary'} size="lg" loading={scanning} disabled={!code.trim() && !scanning} className="h-14 shrink-0 px-6 text-lead">Check</Button>
                  </form>
                  {showCameraButton && (
                    <Button type="button" variant={cameraFirst ? 'primary' : 'secondary'} size="lg" icon={<Camera size={19} />} disabled={scanning} onClick={openCamera} className="mt-3 h-14 w-full text-lead sm:w-auto sm:px-7">Scan with camera</Button>
                  )}
                </>
              )}

              {cameraNote && !cameraOpen && <div className="mt-3"><InlineAlert tone="warning">{cameraNote}</InlineAlert></div>}
              {problem && <div className="mt-3"><InlineAlert tone="critical" title={problem.title}>{problem.message}</InlineAlert></div>}

              {sampleSite && !cameraOpen && (
                <div className="mt-5 border-t border-line pt-4">
                  <h2 className="text-label font-semibold text-ink-2">Sample cards</h2>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    {SAMPLE_CARDS.map((card) => (
                      <button
                        key={card.code}
                        type="button"
                        disabled={scanning}
                        onClick={() => void runScan(card.code)}
                        className="flex min-h-11 flex-col items-start justify-center rounded-lg border border-line-control px-3 py-1.5 text-left transition-colors hover:bg-surface-2 disabled:opacity-50"
                      >
                        <span className="font-mono text-label font-bold text-ink">{card.code}</span>
                        <span className="text-meta text-ink-3">{card.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <div className="order-3 min-w-0 xl:col-span-5">
          {gateQuery.isError && !data ? (
            <ErrorState compact message={(gateQuery.error as Error).message} onRetry={() => { void gateQuery.refetch() }} />
          ) : (
            <Panel title="Recent movements" flush action={wide ? undefined : refresh}>
              {!data ? (
                <RowsSkeleton rows={4} />
              ) : recent.length === 0 ? (
                <p className="px-4 py-4 text-ui text-ink-3 sm:px-5">No movements yet.</p>
              ) : (
                <ul className="divide-y divide-line-soft">
                  {recent.map((event) => <MovementRow key={event.id} event={event} showGate={severalGates} />)}
                </ul>
              )}
            </Panel>
          )}
        </div>
      </div>
    </div>
  )
}

/** One line of the gate register: who, which way, how, and when. */
function MovementRow({ event, showGate }: { event: GateEvent; showGate: boolean }) {
  const refused = event.result === 'Denied'
  const inbound = event.direction === 'IN'
  const where = showGate && event.gate ? ` at ${event.gate}` : ''
  const line = refused
    ? `Refused${where}${event.detail ? `: ${tidy(event.detail)}` : ''}`
    : `${inbound ? 'In' : 'Out'}${where}${event.method ? `, ${event.method}` : ''}`
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
      <span className="grid size-6 shrink-0 place-items-center" role="img" aria-label={refused ? 'Refused' : inbound ? 'Entry' : 'Exit'}>
        {refused ? <SignMark tone="critical" size={14} /> : inbound ? <ArrowDownLeft size={18} className="text-success" aria-hidden="true" /> : <ArrowUpRight size={18} className="text-ink-3" aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-ui font-semibold text-ink">{event.name ? tidy(event.name) : kindLabel(event.kind)}</span>
          <span className="hidden shrink-0 font-mono text-meta font-semibold text-ink-3 sm:inline">{event.code}</span>
        </div>
        <div className="truncate text-label text-ink-3">{line}</div>
      </div>
      <span className="tabular shrink-0 text-label font-semibold text-ink-2">{movementTime(event.createdAt)}</span>
    </li>
  )
}

/** An exclamation mark for the warning triangle (lucide has none without its own frame). */
function Exclamation({ size = 24, strokeWidth = 2.3, className }: { size?: number; strokeWidth?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth * 1.25} strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M12 4.5v9.5" />
      <path d="M12 19.5h.01" />
    </svg>
  )
}

const VERDICT_ICON = { success: Check, critical: X, warning: Exclamation } as const
const VERDICT_TINT = { success: 'bg-tile-success', critical: 'bg-tile-critical', warning: 'bg-tile-warning' } as const

/** The verdict: a safety sign and plain words. It is the first thing the guard reads, from arm's length. */
function Verdict({ tone, title, who, code, reason }: { tone: 'success' | 'critical' | 'warning'; title: string; who?: string; code?: string; reason?: string }) {
  return (
    <div className={cn('flex items-center gap-4 px-4 py-5 sm:gap-5 sm:px-6 sm:py-6', VERDICT_TINT[tone])}>
      <SafetySign tone={tone} icon={VERDICT_ICON[tone]} size={72} className="shrink-0" />
      <div className="min-w-0">
        <h2 className="font-display text-h1 font-bold leading-[1.05] text-ink sm:text-d3">{title}</h2>
        {(who || code) && (
          <p className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-lead font-semibold leading-snug text-ink">
            {who && <span className="min-w-0 break-words">{tidy(who)}</span>}
            {code && <span className="font-mono text-label font-semibold text-ink-2">{code}</span>}
          </p>
        )}
        {reason && <p className={cn('text-lead leading-snug text-ink', who || code ? 'mt-1 font-normal text-ink-2' : 'mt-2 font-medium')}>{reason}</p>}
      </div>
    </div>
  )
}

/** A checked card: the verdict, who it is, the three checks, and the one thing to do next. */
function ScanResult({ scan, code, eligible, gate, problem, acting, logging, manualRequired, manualReason, onManualReasonChange, onConfirm, onRefuse, onCancel }: {
  scan: GateScan
  /** The code as it was scanned or typed, for a card that is not on record. */
  code: string
  eligible: boolean
  /** The gate's name when the site has more than one; empty otherwise. */
  gate: string
  problem: Problem | null
  acting: boolean
  logging: boolean
  /** Typed (manual) entry: the guard must give a reason before the movement can be recorded. */
  manualRequired: boolean
  manualReason: string
  onManualReasonChange: (value: string) => void
  onConfirm: () => void
  onRefuse: () => void
  onCancel: () => void
}) {
  const photoSrc = usePhotoSrc(scan.kind === 'worker' && scan.id ? photoPath('worker', scan.id, scan.photoTag) : null)
  const outbound = scan.suggestedDirection === 'OUT'
  const notice = eligible ? scan.notice : ''
  const baseChecks = scan.found ? [scan.identification, scan.induction, scan.authorization].filter((item): item is NonNullable<typeof item> => Boolean(item)) : []
  // When the zone passed, the zone line is shown as well; when it refused, the authorization line already carries that reason.
  const checks = scan.geo?.enforced && scan.geo.ok && scan.found
    ? [...baseChecks, { label: 'Site zone', value: `Within ${scan.geo.radiusM ?? '—'} m (${scan.geo.distanceM ?? '—'} m away)`, verified: true }]
    : baseChecks
  const shownCode = scan.code || code
  return (
    <div aria-live="polite">
      <div role={eligible ? 'status' : 'alert'}>
        {eligible
          ? <Verdict tone={notice ? 'warning' : 'success'} title={outbound ? 'Allowed out' : 'Allowed in'} reason={notice || scan.message} />
          : <Verdict tone="critical" title="Not allowed" reason={scan.message || 'This card is not registered for this project.'} />}
      </div>

      {scan.found ? (
        <div className="flex items-center gap-4 border-t border-line px-4 py-4 sm:px-6">
          {scan.kind === 'worker' && (
            <WorkerPortrait name={scan.name ?? scan.code} code={scan.code} photoUrl={photoSrc} className="aspect-[4/5] w-20 shrink-0 border border-line-strong" rounded="lg" />
          )}
          <div className="min-w-0">
            <div className="break-words text-h3 font-bold leading-tight text-ink">{scan.name ? tidy(scan.name) : kindLabel(scan.kind)}</div>
            {scan.subtitle && <div className="mt-0.5 text-ui leading-snug text-ink-2">{tidy(scan.subtitle)}</div>}
            {shownCode && <div className="mt-1 font-mono text-label font-semibold text-ink-3">{shownCode}</div>}
          </div>
        </div>
      ) : shownCode ? (
        <div className="border-t border-line px-4 py-4 font-mono text-lead font-bold text-ink sm:px-6">{shownCode}</div>
      ) : null}

      {checks.length > 0 && (
        <ul className="grid grid-cols-1 gap-x-5 gap-y-1.5 border-t border-line px-4 py-3.5 sm:grid-cols-3 sm:px-6">
          {checks.map((check) => (
            <li key={check.label} className="flex items-start gap-2 text-label leading-snug">
              <SignMark tone={check.verified ? 'success' : 'critical'} size={12} className="mt-[0.3rem] shrink-0" />
              <span className="min-w-0"><span className="text-ink-3 sm:block">{check.label}<span className="sm:hidden">: </span></span><span className="font-semibold text-ink">{check.value}</span></span>
            </li>
          ))}
        </ul>
      )}

      {scan.attendance && (
        <div className="border-t border-line px-4 py-2.5 sm:px-6">
          <p className="text-label leading-snug text-ink-2">
            <span className="font-semibold text-ink">{scan.attendance.shift} shift</span>
            {' · '}{formatDate(scan.attendance.attendanceDate)}
            {scan.attendance.rosteredShift !== scan.attendance.shift && <> · rostered: {scan.attendance.rosteredShift}</>}
            {scan.attendance.alreadyIn && scan.attendance.lastInAt && <> · already in at {formatTime(scan.attendance.lastInAt)}</>}
          </p>
        </div>
      )}

      <div className="border-t border-line p-4 sm:px-6 sm:py-5">
        {problem && <div className="mb-3"><InlineAlert tone="critical" title={problem.title}>{problem.message}</InlineAlert></div>}
        {eligible ? (
          <>
            {manualRequired && (
              <div className="mb-3">
                <label htmlFor="gate-manual-reason" className="label">Reason for manual entry<span className="ml-0.5 text-critical">*</span></label>
                <textarea
                  id="gate-manual-reason"
                  value={manualReason}
                  onChange={(event) => onManualReasonChange(event.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder="e.g. Card forgotten — photo checked"
                  className="field w-full resize-y py-2 leading-relaxed"
                  aria-invalid={manualReason.trim().length > 0 && manualReason.trim().length < 10}
                />
                <p className="mt-1 text-meta text-ink-3">At least 10 characters. This reason is saved with the entry.</p>
              </div>
            )}
            <Button type="button" variant="primary" size="lg" onClick={onConfirm} disabled={logging || (manualRequired && manualReason.trim().length < 10)} loading={acting} icon={outbound ? <LogOut size={20} /> : <LogIn size={20} />} className="h-14 w-full text-lead">
              {outbound ? 'Record exit' : 'Record entry'}
            </Button>
          </>
        ) : (
          <Button type="button" variant="danger" size="lg" onClick={onRefuse} disabled={acting} loading={logging} className="h-14 w-full text-lead">Record refusal</Button>
        )}
        <div className="mt-2 flex items-center justify-between gap-3">
          <Button type="button" variant="ghost" size="md" className="h-11" onClick={onCancel} disabled={acting || logging}>Cancel</Button>
          {gate && <span className="truncate text-label text-ink-3">{gate}</span>}
        </div>
      </div>
    </div>
  )
}
