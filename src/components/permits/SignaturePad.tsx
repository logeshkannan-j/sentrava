import { Eraser, PenLine } from 'lucide-react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/primitives'

export interface SignaturePadHandle {
  clear: () => void
  /** PNG of the drawing, scaled to at most 900 px wide. '' when nothing was drawn. */
  toDataUrl: () => string
}

const INK = '#13213A'
const MIN_INK_LENGTH = 60

/**
 * Draw a signature with a mouse, finger or pen. The paper area stays white in both themes, like the printed permit.
 */
export const SignaturePad = forwardRef<SignaturePadHandle, { onInkChange?: (hasInk: boolean) => void; disabled?: boolean; height?: number; describedBy?: string }>(
  function SignaturePad({ onInkChange, disabled = false, height = 170, describedBy }, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const wrapRef = useRef<HTMLDivElement | null>(null)
    const drawing = useRef(false)
    const last = useRef<{ x: number; y: number } | null>(null)
    const inkLength = useRef(0)
    const [hasInk, setHasInk] = useState(false)

    const reportInk = useCallback((value: boolean) => {
      setHasInk(value)
      onInkChange?.(value)
    }, [onInkChange])

    const setup = useCallback(() => {
      const canvas = canvasRef.current
      const wrap = wrapRef.current
      if (!canvas || !wrap) return
      const ratio = Math.min(window.devicePixelRatio || 1, 2.5)
      const width = Math.max(200, wrap.clientWidth)
      // Resizing wipes the canvas, so keep the drawing and put it back.
      const previous = inkLength.current > 0 ? canvas.toDataURL('image/png') : ''
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      const context = canvas.getContext('2d')
      if (!context) return
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.strokeStyle = INK
      if (previous) {
        const image = new Image()
        image.onload = () => context.drawImage(image, 0, 0, width, height)
        image.src = previous
      }
    }, [height])

    useEffect(() => {
      setup()
      const wrap = wrapRef.current
      if (!wrap || typeof ResizeObserver === 'undefined') return
      let lastWidth = wrap.clientWidth
      const observer = new ResizeObserver(() => {
        if (Math.abs(wrap.clientWidth - lastWidth) < 2) return
        lastWidth = wrap.clientWidth
        setup()
      })
      observer.observe(wrap)
      return () => observer.disconnect()
    }, [setup])

    const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      const rect = event.currentTarget.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }

    const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (disabled) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      drawing.current = true
      const start = point(event)
      last.current = start
      const context = canvasRef.current?.getContext('2d')
      if (!context) return
      context.beginPath()
      context.fillStyle = INK
      context.arc(start.x, start.y, 1.1, 0, Math.PI * 2)
      context.fill()
    }

    const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!drawing.current || disabled) return
      const context = canvasRef.current?.getContext('2d')
      const from = last.current
      if (!context || !from) return
      const events = typeof event.nativeEvent.getCoalescedEvents === 'function' ? event.nativeEvent.getCoalescedEvents() : []
      const rect = event.currentTarget.getBoundingClientRect()
      const points = events.length ? events.map((item) => ({ x: item.clientX - rect.left, y: item.clientY - rect.top })) : [point(event)]
      const pressure = event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5
      context.lineWidth = 1.4 + pressure * 2.2
      let previous = from
      for (const next of points) {
        const mid = { x: (previous.x + next.x) / 2, y: (previous.y + next.y) / 2 }
        context.beginPath()
        context.moveTo(previous.x, previous.y)
        context.quadraticCurveTo(previous.x, previous.y, mid.x, mid.y)
        context.lineTo(next.x, next.y)
        context.stroke()
        inkLength.current += Math.hypot(next.x - previous.x, next.y - previous.y)
        previous = next
      }
      last.current = previous
      if (!hasInk && inkLength.current >= MIN_INK_LENGTH) reportInk(true)
    }

    const stop = () => {
      drawing.current = false
      last.current = null
    }

    const clear = useCallback(() => {
      const canvas = canvasRef.current
      const context = canvas?.getContext('2d')
      if (canvas && context) {
        context.save()
        context.setTransform(1, 0, 0, 1, 0, 0)
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.restore()
      }
      inkLength.current = 0
      reportInk(false)
    }, [reportInk])

    useImperativeHandle(ref, () => ({
      clear,
      toDataUrl: () => {
        const canvas = canvasRef.current
        if (!canvas || inkLength.current < MIN_INK_LENGTH) return ''
        const scale = Math.min(1, 900 / canvas.width)
        const out = document.createElement('canvas')
        out.width = Math.max(40, Math.round(canvas.width * scale))
        out.height = Math.max(20, Math.round(canvas.height * scale))
        out.getContext('2d')?.drawImage(canvas, 0, 0, out.width, out.height)
        return out.toDataURL('image/png')
      },
    }), [clear])

    return (
      <div className="space-y-2">
        <div ref={wrapRef} className={cn('relative overflow-hidden rounded-xl border border-line bg-white', disabled && 'opacity-60')}>
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="Signature box. Draw your signature here with a mouse, finger or pen. You can also choose Type my name."
            aria-describedby={describedBy}
            className={cn('block touch-none', disabled ? 'cursor-not-allowed' : 'cursor-crosshair')}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={stop}
            onPointerCancel={stop}
            onPointerLeave={stop}
          />
          <div className="pointer-events-none absolute inset-x-5 bottom-9 border-b border-dashed border-[#9aa3b2]" aria-hidden="true" />
          {!hasInk && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-[#6b7280]" aria-hidden="true">
              <PenLine size={12} /> Sign above the line
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-ink-3" aria-live="polite">{hasInk ? 'Signature drawn.' : 'Nothing drawn yet.'}</span>
          <Button size="xs" variant="ghost" icon={<Eraser size={12} />} onClick={clear} disabled={disabled || !hasInk}>Clear</Button>
        </div>
      </div>
    )
  },
)
