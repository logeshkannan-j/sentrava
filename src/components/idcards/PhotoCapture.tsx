// Take a photo with the device camera or upload one, then crop it to a 4:5 ID portrait (480 × 600 JPEG).
import { Camera, Check, ImageUp, RotateCcw, SwitchCamera, ZoomIn, ZoomOut } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '../../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/primitives'
import { InlineAlert } from '../ui/states'

export const PHOTO_WIDTH = 480
export const PHOTO_HEIGHT = 600
const PHOTO_QUALITY = 0.82
const MAX_ZOOM = 4
const MAX_FILE_BYTES = 25 * 1024 * 1024

interface Source { url: string; image: HTMLImageElement; width: number; height: number; from: 'camera' | 'file' }
interface Crop { zoom: number; cx: number; cy: number }

/** Width of the cropped area in image pixels at zoom 1: the widest 4:5 box that fits in the image. */
const baseWidth = (width: number, height: number) => Math.min(width, height * 0.8)

function clampCrop(crop: Crop, width: number, height: number): Crop {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, crop.zoom))
  const sw = baseWidth(width, height) / zoom
  const sh = sw * 1.25
  return {
    zoom,
    cx: Math.min(width - sw / 2, Math.max(sw / 2, crop.cx)),
    cy: Math.min(height - sh / 2, Math.max(sh / 2, crop.cy)),
  }
}

/** Draw the cropped area into a 480 × 600 JPEG. */
function renderPortrait(image: CanvasImageSource, width: number, height: number, crop: Crop): string {
  const sw = baseWidth(width, height) / crop.zoom
  const sh = sw * 1.25
  const canvas = document.createElement('canvas')
  canvas.width = PHOTO_WIDTH
  canvas.height = PHOTO_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot prepare the photo.')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, PHOTO_WIDTH, PHOTO_HEIGHT)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, crop.cx - sw / 2, crop.cy - sh / 2, sw, sh, 0, 0, PHOTO_WIDTH, PHOTO_HEIGHT)
  return canvas.toDataURL('image/jpeg', PHOTO_QUALITY)
}

function cameraErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The camera is blocked. Allow the camera for this site in the browser settings, or upload a photo instead.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'No camera was found on this device. Upload a photo instead.'
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'Another app is using the camera. Close it and try again, or upload a photo.'
  return 'The camera could not be opened. Upload a photo instead.'
}

export interface PhotoCaptureDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Whose photo this is, shown in the title. */
  personName?: string
  /** Receives the finished JPEG as a data address. Return a promise to show "Saving…"; throw to keep the dialog open. */
  onConfirm: (dataUrl: string) => void | Promise<void>
  confirmLabel?: string
}

export function PhotoCaptureDialog({ open, onOpenChange, personName, onConfirm, confirmLabel = 'Use this photo' }: PhotoCaptureDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent variant="wide" aria-describedby="photo-capture-help">
        <PhotoCaptureBody personName={personName} onConfirm={onConfirm} confirmLabel={confirmLabel} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

// Mounted only while the dialog is open, so the camera always stops when it closes.
function PhotoCaptureBody({ personName, onConfirm, confirmLabel, onClose }: { personName?: string; onConfirm: PhotoCaptureDialogProps['onConfirm']; confirmLabel: string; onClose: () => void }) {
  const [mode, setMode] = useState<'choose' | 'camera' | 'crop'>('choose')
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [cameraCount, setCameraCount] = useState(0)
  const [starting, setStarting] = useState(false)
  const [source, setSource] = useState<Source | null>(null)
  const [crop, setCrop] = useState<Crop>({ zoom: 1, cx: 0, cy: 0 })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const captureRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const sourceRef = useRef<Source | null>(null)
  const canUseCamera = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && window.isSecureContext

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setStream(null)
  }, [])

  // Stop the camera and free the picture when the dialog closes.
  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url)
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !stream) return
    video.srcObject = stream
    void video.play().catch(() => { /* playback starts once the video is visible */ })
  }, [stream, mode])

  const startCamera = useCallback(async (nextFacing: 'user' | 'environment') => {
    setError('')
    if (!canUseCamera) { captureRef.current?.click(); return }
    stopCamera()
    setStarting(true)
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      streamRef.current = media
      setStream(media)
      setFacing(nextFacing)
      setMode('camera')
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        setCameraCount(devices.filter((device) => device.kind === 'videoinput').length)
      } catch { setCameraCount(1) }
    } catch (cameraError) {
      setError(cameraErrorMessage(cameraError))
      setMode('choose')
    } finally {
      setStarting(false)
    }
  }, [canUseCamera, stopCamera])

  const openImage = useCallback(async (file: Blob, from: Source['from']) => {
    setError('')
    if (file.size > MAX_FILE_BYTES) { setError('This file is larger than 25 MB. Choose a smaller photo.'); return }
    if (file.type && !file.type.startsWith('image/')) { setError('Choose a photo file (JPG, PNG or WebP).'); return }
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.decoding = 'async'
    image.src = url
    try {
      await image.decode()
    } catch {
      URL.revokeObjectURL(url)
      setError('This photo cannot be opened here. Choose a JPG or PNG photo.')
      return
    }
    const width = image.naturalWidth
    const height = image.naturalHeight
    if (width < 120 || height < 120) {
      URL.revokeObjectURL(url)
      setError('This photo is too small. Use a clearer, larger photo.')
      return
    }
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current.url)
    const next = { url, image, width, height, from }
    sourceRef.current = next
    setSource(next)
    setCrop(clampCrop({ zoom: 1, cx: width / 2, cy: height / 2 }, width, height))
    setMode('crop')
  }, [])

  const capture = useCallback(() => {
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    stopCamera()
    canvas.toBlob((blob) => { if (blob) void openImage(blob, 'camera') }, 'image/jpeg', 0.92)
  }, [stopCamera, openImage])

  const retake = () => {
    if (source?.from === 'camera' && canUseCamera) void startCamera(facing)
    else if (source?.from === 'camera') captureRef.current?.click()
    else fileRef.current?.click()
  }

  const confirm = async () => {
    if (!source) return
    setSaving(true)
    setError('')
    try {
      await onConfirm(renderPortrait(source.image, source.width, source.height, crop))
      onClose()
    } catch (saveError) {
      setError((saveError as Error)?.message || 'The photo could not be saved. Try again.')
    } finally {
      setSaving(false)
    }
  }

  const onFile = (event: React.ChangeEvent<HTMLInputElement>, from: Source['from']) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void openImage(file, from)
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{personName ? `Photo of ${personName}` : 'ID card photo'}</DialogTitle>
        <DialogDescription id="photo-capture-help">
          Face the camera, look straight ahead, no helmet or dark glasses, plain background. The photo is cropped to the ID card size.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        {error && <InlineAlert tone="warning">{error}</InlineAlert>}

        {mode === 'choose' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => { void startCamera(facing) }}
              disabled={starting}
              className="group flex min-h-[148px] flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-gold-bright/40 bg-gold-soft/40 p-5 text-center transition-colors hover:border-gold-bright hover:bg-gold-soft focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-60"
            >
              <span className="grid size-12 place-items-center rounded-2xl bg-gold-bright text-[#13213A]"><Camera size={22} /></span>
              <span className="text-[14px] font-bold text-ink">{starting ? 'Opening camera…' : 'Take photo'}</span>
              <span className="text-[11.5px] leading-snug text-ink-2">{canUseCamera ? 'Use this device’s camera' : 'Opens your phone’s camera'}</span>
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="group flex min-h-[148px] flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-line bg-surface-2 p-5 text-center transition-colors hover:border-ink-3/60 hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-gold"
            >
              <span className="grid size-12 place-items-center rounded-2xl border border-line bg-surface text-ink"><ImageUp size={22} /></span>
              <span className="text-[14px] font-bold text-ink">Upload photo</span>
              <span className="text-[11.5px] leading-snug text-ink-2">JPG, PNG or WebP from this device</span>
            </button>
          </div>
        )}

        {mode === 'camera' && (
          <div className="mx-auto w-full max-w-[340px]">
            <div className="relative aspect-[4/5] overflow-hidden rounded-2xl border border-line bg-[#05080d]">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                aria-label="Camera preview"
                className={cn('absolute inset-0 h-full w-full object-cover', facing === 'user' && '-scale-x-100')}
              />
              <FaceGuide />
            </div>
            <div className="mt-3 flex items-center justify-center gap-3">
              {cameraCount > 1 && (
                <Button variant="secondary" size="md" icon={<SwitchCamera size={16} />} onClick={() => { void startCamera(facing === 'user' ? 'environment' : 'user') }} aria-label={facing === 'user' ? 'Switch to the back camera' : 'Switch to the front camera'}>
                  Switch
                </Button>
              )}
              <button
                type="button"
                onClick={capture}
                disabled={!stream}
                className="grid size-16 place-items-center rounded-full border-4 border-gold-bright bg-white text-[#13213A] shadow-[0_10px_24px_-10px_rgba(0,0,0,.6)] transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-50"
                aria-label="Take the photo"
              >
                <Camera size={24} />
              </button>
              <Button variant="ghost" size="md" onClick={() => { stopCamera(); setMode(source ? 'crop' : 'choose') }}>Back</Button>
            </div>
          </div>
        )}

        {mode === 'crop' && source && (
          <CropEditor source={source} crop={crop} onChange={(next) => setCrop(clampCrop(next, source.width, source.height))} />
        )}

        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => onFile(event, 'file')} />
        <input ref={captureRef} type="file" accept="image/*" capture="user" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => onFile(event, 'camera')} />
      </DialogBody>
      <DialogFooter>
        {mode === 'crop' ? (
          <>
            <Button variant="ghost" icon={<RotateCcw size={15} />} onClick={retake} disabled={saving}>{source?.from === 'camera' ? 'Retake' : 'Choose another'}</Button>
            <Button variant="primary" icon={<Check size={15} />} onClick={() => { void confirm() }} loading={saving}>{saving ? 'Saving…' : confirmLabel}</Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        )}
      </DialogFooter>
    </>
  )
}

function FaceGuide() {
  return (
    <svg viewBox="0 0 400 500" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
      <defs>
        <mask id="face-guide-mask">
          <rect width="400" height="500" fill="white" />
          <ellipse cx="200" cy="215" rx="118" ry="152" fill="black" />
        </mask>
      </defs>
      <rect width="400" height="500" fill="rgba(4,7,13,.42)" mask="url(#face-guide-mask)" />
      <ellipse cx="200" cy="215" rx="118" ry="152" fill="none" stroke="rgba(255,255,255,.85)" strokeWidth="3" strokeDasharray="10 8" />
    </svg>
  )
}

/** Drag to move, pinch / wheel / slider / + and − keys to zoom. */
function CropEditor({ source, crop, onChange }: { source: Source; crop: Crop; onChange: (crop: Crop) => void }) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [frameWidth, setFrameWidth] = useState(0)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const cropRef = useRef(crop)
  useEffect(() => { cropRef.current = crop }, [crop])
  const sw = baseWidth(source.width, source.height) / crop.zoom
  const scale = frameWidth ? frameWidth / sw : 0
  const frameHeight = frameWidth * 1.25

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const update = () => setFrameWidth(frame.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  // The ref always holds the latest crop, so several moves within one frame all count.
  const apply = useCallback((next: Crop) => {
    const clamped = clampCrop(next, source.width, source.height)
    cropRef.current = clamped
    onChange(clamped)
  }, [onChange, source.width, source.height])

  const zoomBy = useCallback((factor: number) => {
    const current = cropRef.current
    apply({ ...current, zoom: current.zoom * factor })
  }, [apply])

  // Wheel zoom needs a listener that may cancel page scrolling.
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      zoomBy(Math.exp(-event.deltaY * 0.0015))
    }
    frame.addEventListener('wheel', onWheel, { passive: false })
    return () => frame.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId)
    if (!previous || !scale) return
    const current = cropRef.current
    if (pointers.current.size >= 2) {
      const others = [...pointers.current.entries()].filter(([id]) => id !== event.pointerId).map(([, point]) => point)
      const other = others[0]
      const before = Math.hypot(previous.x - other.x, previous.y - other.y)
      const after = Math.hypot(event.clientX - other.x, event.clientY - other.y)
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (before > 4) apply({ ...current, zoom: current.zoom * (after / before) })
      return
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    apply({ ...current, cx: current.cx - (event.clientX - previous.x) / scale, cy: current.cy - (event.clientY - previous.y) / scale })
  }
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => { pointers.current.delete(event.pointerId) }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = sw * 0.04
    const current = cropRef.current
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    if (moves[event.key]) {
      event.preventDefault()
      // Arrow keys move the photo inside the frame, like dragging it.
      apply({ ...current, cx: current.cx - moves[event.key][0], cy: current.cy - moves[event.key][1] })
    } else if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomBy(1.1) }
    else if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomBy(1 / 1.1) }
    else if (event.key === '0') { event.preventDefault(); apply({ zoom: 1, cx: source.width / 2, cy: source.height / 2 }) }
  }

  return (
    <div className="mx-auto w-full max-w-[340px]">
      <div
        ref={frameRef}
        tabIndex={0}
        role="group"
        aria-roledescription="photo crop"
        aria-label="Crop the photo. Drag or use the arrow keys to move it, and the plus and minus keys to zoom."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        className="relative aspect-[4/5] cursor-grab touch-none select-none overflow-hidden rounded-2xl border border-line bg-[#05080d] outline-none focus-visible:ring-2 focus-visible:ring-gold-bright active:cursor-grabbing"
      >
        {scale > 0 && (
          <img
            src={source.url}
            alt=""
            draggable={false}
            className="pointer-events-none absolute left-0 top-0 max-w-none origin-top-left"
            style={{
              width: source.width * scale,
              height: source.height * scale,
              transform: `translate(${frameWidth / 2 - crop.cx * scale}px, ${frameHeight / 2 - crop.cy * scale}px)`,
            }}
          />
        )}
        <FaceGuide />
      </div>
      <div className="mt-3 flex items-center gap-2.5">
        <button type="button" onClick={() => zoomBy(1 / 1.15)} className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-surface-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-gold" aria-label="Zoom out"><ZoomOut size={17} /></button>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={crop.zoom}
          onChange={(event) => apply({ ...cropRef.current, zoom: Number(event.target.value) })}
          aria-label="Zoom"
          className="h-2 min-w-0 flex-1 cursor-pointer accent-[var(--gold-bright)]"
        />
        <button type="button" onClick={() => zoomBy(1.15)} className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-surface-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-gold" aria-label="Zoom in"><ZoomIn size={17} /></button>
      </div>
      <p className="mt-1.5 text-center text-[11.5px] text-ink-3">Drag to move · pinch or use the slider to zoom</p>
    </div>
  )
}
