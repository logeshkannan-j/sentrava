import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useMediaQuery, whenIdle } from '../../lib/hooks'
import { cn } from '../../lib/utils'
import { BiggieBadge } from './BiggieBadge'
import type { BiggieMood } from './biggie-mood'
import type { BiggieSceneHandle, BiggieView } from './biggie-scene'

type Point = { x: number; y: number }
type SceneModule = typeof import('./biggie-scene')

let scenePromise: Promise<SceneModule> | null = null

/**
 * three.js and the model are fetched the first time a live Biggie is wanted, and only then: they are not
 * part of the app's main bundle.
 */
function loadScene(): Promise<SceneModule> {
  scenePromise ??= import('./biggie-scene').catch((error: unknown) => {
    scenePromise = null
    throw error
  })
  return scenePromise
}

/** Set once the browser has refused hardware 3D, so later Biggies go straight to the still picture. */
let refused = false
let hardwareChecked = false

/**
 * Can this browser draw 3D on the graphics card? Asked once, with a throwaway canvas, before any 3D code is
 * fetched: a browser that would draw 3D on the processor (or not at all) never downloads three.js.
 */
function hasHardware3D(): boolean {
  if (hardwareChecked) return !refused
  hardwareChecked = true
  try {
    const context = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true, powerPreference: 'low-power' })
    if (!context) refused = true
    context?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    refused = true
  }
  return !refused
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
/** A small phone screen, upright or on its side. */
const SMALL_SCREEN = '(max-width: 767px), (max-height: 480px)'

/** Devices that should not spend memory and battery on a 3D assistant: 4 GB or less, or data saver on. */
function deviceCanAfford(): boolean {
  if (typeof navigator === 'undefined') return false
  const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  if (typeof device.deviceMemory === 'number' && device.deviceMemory <= 4) return false
  if (device.connection?.saveData) return false
  return true
}

interface Biggie3DProps {
  /** Pixel size, or `full` for a responsive square that fills its parent. */
  size?: number | 'full'
  /** Explicit width and height in pixels for slots that are not square (overrides `size`). */
  width?: number
  height?: number
  className?: string
  /** What Biggie is doing: at rest (`idle`), speaking a suggestion (`talk`) or pointing at what it is about (`point`). */
  mood?: BiggieMood
  /**
   * `full` shows the whole robot on its glowing platform; `bust` frames the hard hat, face and shoulders for
   * small slots; `stage` shows the whole robot standing free.
   */
  view?: BiggieView
  /** A point on the page (client pixels) to turn and look at, such as where the person just tapped. */
  focusPoint?: Point | null
  /** Which side a pointing gesture goes to: −1 the viewer's left, +1 the viewer's right. */
  pointSide?: -1 | 1
  /** Stop drawing while the companion is covered or tucked away; drawing picks up where it left off. */
  paused?: boolean
  /** Set false to show only the still picture. */
  live?: boolean
  /** Called once Biggie is on screen: after the first 3D frame, or at once when the still picture is all there will be. */
  onReady?: () => void
  /** `live` while the 3D model is drawn, `still` while the picture is shown. */
  onModeChange?: (mode: 'live' | 'still') => void
  /** Accessible description; defaults to a description of Biggie. */
  label?: string
}

/**
 * Biggie, SENTRAVA's site safety assistant. The still picture shows at once. On a device that can afford it,
 * the live 3D robot (`biggie-scene.ts`) replaces it once the page is idle; it draws only while it moves and
 * stops when the tab is hidden, when it is off screen or covered, and when it is still. Reduced motion,
 * 4 GB of memory or less, a small phone screen, data saver or a browser without hardware 3D keep the still
 * picture. Everything the 3D model held on the graphics card is freed when Biggie is removed.
 */
export function Biggie3D({
  size = 96, width, height, className, mood, view = 'full', focusPoint = null, pointSide, paused = false, live = true,
  onReady, onModeChange, label,
}: Biggie3DProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<BiggieSceneHandle | null>(null)
  const reducedMotion = useMediaQuery(REDUCED_MOTION)
  const smallScreen = useMediaQuery(SMALL_SCREEN)
  const [failed, setFailed] = useState(refused)
  const [drawing, setDrawing] = useState(false)
  const wanted = live && !failed && !reducedMotion && !smallScreen && deviceCanAfford()

  const calm: BiggieMood = mood === 'talk' || mood === 'point' ? mood : 'idle'
  const side: 1 | -1 = pointSide === -1 ? -1 : 1
  const focusX = focusPoint?.x ?? null
  const focusY = focusPoint?.y ?? null

  // The latest wishes, for a scene that arrives after they were made.
  const latest = useRef({ calm, side, focusPoint, paused, onReady, onModeChange })
  useLayoutEffect(() => {
    latest.current = { calm, side, focusPoint, paused, onReady, onModeChange }
  })

  useEffect(() => {
    if (!wanted) return
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    let handle: BiggieSceneHandle | null = null
    const giveUp = () => {
      handle?.dispose()
      handle = null
      handleRef.current = null
      if (cancelled) return
      setDrawing(false)
      setFailed(true)
    }
    const cancelIdle = whenIdle(() => {
      if (!hasHardware3D()) {
        setFailed(true)
        return
      }
      loadScene().then((scene) => {
        if (cancelled) return
        try {
          handle = scene.mountBiggieScene({
            host,
            view,
            mood: latest.current.calm,
            onReady: () => {
              if (!cancelled) setDrawing(true)
            },
            // The graphics card was taken away (a driver reset, too many 3D pages): keep the picture.
            onLost: giveUp,
          })
        } catch {
          refused = true
          giveUp()
          return
        }
        handleRef.current = handle
        const now = latest.current
        handle.setPointSide(now.side)
        handle.setFocus(now.focusPoint)
        handle.setPaused(now.paused)
      }, () => {
        // The 3D code could not be fetched (offline, or a new version of the app): the picture stays.
        if (!cancelled) setFailed(true)
      })
    }, 2500)
    return () => {
      cancelled = true
      cancelIdle()
      handle?.dispose()
      handleRef.current = null
      setDrawing(false)
    }
  }, [wanted, view])

  useEffect(() => { handleRef.current?.setMood(calm) }, [calm, drawing])
  useEffect(() => { handleRef.current?.setPointSide(side) }, [side, drawing])
  useEffect(() => {
    handleRef.current?.setFocus(focusX === null || focusY === null ? null : { x: focusX, y: focusY })
  }, [focusX, focusY, drawing])
  useEffect(() => { handleRef.current?.setPaused(paused) }, [paused, drawing])

  const mode = drawing ? 'live' : 'still'
  useEffect(() => { latest.current.onModeChange?.(mode) }, [mode])
  const readyCalled = useRef(false)
  useEffect(() => {
    if (readyCalled.current || (wanted && !drawing)) return
    readyCalled.current = true
    latest.current.onReady?.()
  }, [wanted, drawing])

  const boxStyle = width || height
    ? { width: width ?? height, height: height ?? width }
    : size === 'full' ? undefined : { width: size, height: size }

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={label ?? 'Biggie, SENTRAVA’s site safety assistant'}
      data-biggie-mode={mode}
      className={cn('relative shrink-0 select-none overflow-hidden', size === 'full' && !width && !height && 'aspect-square w-full', className)}
      style={boxStyle}
    >
      {!drawing && <BiggieBadge view={view === 'bust' ? 'bust' : 'stage'} fill />}
    </div>
  )
}
