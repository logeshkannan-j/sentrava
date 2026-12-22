// Read a QR code with the device camera (see src/lib/camera-scan.ts for which browsers can).
import { Camera, SwitchCamera, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CAMERA_SUPPORT_MESSAGE, detectorClass } from '../../lib/camera-scan'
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
      if (!Detector) { setError(CAMERA_SUPPORT_MESSAGE['no-reader']); return }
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
        const detector = new Detector({ formats: ['qr_code'] })
        const tick = async () => {
          if (cancelled || doneRef.current) return
          try {
            if (video.readyState >= 2) {
              const found = await detector.detect(video)
              const value = found.find((item) => item.rawValue)?.rawValue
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
        setError(name === 'NotAllowedError' ? 'The camera is blocked. Allow the camera for this site in the browser settings.' : name === 'NotFoundError' ? 'No camera was found on this device.' : 'The camera could not be opened.')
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
      <div className="relative mx-auto aspect-square w-full max-w-[300px] overflow-hidden rounded-2xl border border-[#8DB9F0]/35 bg-black">
        <video ref={videoRef} playsInline muted autoPlay aria-label="Camera view for scanning a QR code" className="absolute inset-0 h-full w-full object-cover" />
        <div className="pointer-events-none absolute inset-[14%] rounded-2xl border-2 border-[#8DB9F0]/80 shadow-[0_0_0_999px_rgba(0,0,0,.35)]" aria-hidden="true" />
        {!ready && !error && <div className="absolute inset-0 grid place-items-center text-[12px] font-semibold text-[#C7D1E0]"><span className="flex items-center gap-2"><Camera size={15} />Opening camera…</span></div>}
        {error && <div className="absolute inset-0 grid place-items-center bg-black/80 p-5 text-center text-[12.5px] font-semibold leading-relaxed text-[#F5B69E]" role="alert">{error}</div>}
      </div>
      <p className="mt-2.5 text-center text-[12px] text-[#9EACC0]" aria-live="polite">{error ? 'Use a QR scanner or type the ID instead.' : 'Hold the card’s QR code inside the square.'}</p>
      <div className="mt-3 flex justify-center gap-2">
        {cameras > 1 && !error && (
          <Button type="button" variant="secondary" size="sm" icon={<SwitchCamera size={14} />} className="border-white/12 bg-white/[0.05] text-[#DCE4EF] hover:bg-white/[0.09]" onClick={() => setFacing((current) => (current === 'environment' ? 'user' : 'environment'))}>Switch camera</Button>
        )}
        <Button type="button" variant="secondary" size="sm" icon={<X size={14} />} className="border-white/12 bg-white/[0.05] text-[#DCE4EF] hover:bg-white/[0.09]" onClick={() => { stop(); onClose() }}>Close camera</Button>
      </div>
    </div>
  )
}
