// Read a QR code with the device camera: the browser's own BarcodeDetector where it has one
// (Chrome on Android), otherwise the bundled jsQR reader on a canvas (Safari/Firefox).
import { SwitchCamera, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { detectorClass } from '../../lib/camera-scan'
import { Button } from '../ui/primitives'

export function CameraQrScanner({ onResult, onClose }: { onResult: (value: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const doneRef = useRef(false)
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [cameras, setCameras] = useState(0)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const resultRef = useRef(onResult)
  useEffect(() => { resultRef.current = onResult }, [onResult])

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [])

  useEffect(() => {
    let cancelled = false
    let timer = 0
    const Detector = detectorClass()
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError('No camera is available in this browser. Type the ID instead.'); return }
      const jsQr = Detector ? null : (await import('jsqr')).default
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return }
        stop()
        streamRef.current = stream
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play().catch(() => undefined)
        setReady(true)
        navigator.mediaDevices.enumerateDevices().then((devices) => { if (!cancelled) setCameras(devices.filter((device) => device.kind === 'videoinput').length) }).catch(() => undefined)
        const detector = Detector ? new Detector({ formats: ['qr_code'] }) : null
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d', { willReadFrequently: true })
        const tick = async () => {
          if (cancelled || doneRef.current) return
          try {
            if (video.readyState >= 2 && video.videoWidth > 0) {
              let value: string | undefined
              if (detector) {
                const found = await detector.detect(video)
                value = found.find((item) => item.rawValue)?.rawValue
              } else if (jsQr && context) {
                canvas.width = video.videoWidth
                canvas.height = video.videoHeight
                context.drawImage(video, 0, 0, canvas.width, canvas.height)
                const image = context.getImageData(0, 0, canvas.width, canvas.height)
                value = jsQr(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data || undefined
              }
              if (value && !doneRef.current) {
                doneRef.current = true
                navigator.vibrate?.(60)
                stop()
                resultRef.current(value)
                return
              }
            }
          } catch { /* a frame that cannot be read: try the next one */ }
          timer = window.setTimeout(() => { void tick() }, 180)
        }
        void tick()
      } catch (cameraError) {
        const name = (cameraError as { name?: string } | null)?.name
        setError(
          name === 'NotAllowedError' ? 'The camera is blocked. Allow the camera for this site in the browser settings, or type the ID.'
          : name === 'NotFoundError' ? 'No camera was found on this device. Type the ID instead.'
          : 'The camera could not be opened. Close other apps that use it and try again, or type the ID.',
        )
      }
    }
    void start()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      stop()
    }
  }, [facing, stop])

  return (
    <div className="w-full">
      <div className="relative mx-auto aspect-square w-full max-w-[320px] overflow-hidden rounded-xl border border-line-strong bg-rail">
        <video ref={videoRef} playsInline muted autoPlay aria-label="Camera view for scanning a QR code" className="absolute inset-0 h-full w-full object-cover" />
        {!error && <div className="pointer-events-none absolute inset-[14%] rounded-xl border-2 border-on-sign/80 shadow-[0_0_0_999px_var(--scrim)]" aria-hidden="true" />}
        {!ready && !error && <div className="absolute inset-0 grid place-items-center text-ui font-semibold text-rail-text" role="status">Opening the camera…</div>}
        {error && <div className="absolute inset-0 grid place-items-center bg-rail p-5 text-center text-ui font-semibold leading-relaxed text-rail-text" role="alert">{error}</div>}
      </div>
      {!error && <p className="mt-2.5 text-center text-ui text-ink-2">Hold the QR code inside the square.</p>}
      <div className="mt-3 flex justify-center gap-2 max-sm:[&>button]:flex-1">
        {cameras > 1 && !error && (
          <Button type="button" variant="secondary" size="lg" icon={<SwitchCamera size={16} />} onClick={() => setFacing((current) => (current === 'environment' ? 'user' : 'environment'))}>Switch camera</Button>
        )}
        <Button type="button" variant="secondary" size="lg" icon={<X size={16} />} onClick={() => { stop(); onClose() }}>Close camera</Button>
      </div>
    </div>
  )
}
