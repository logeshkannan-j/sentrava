import { cn } from '../../lib/utils'

const MARK_SRC = '/brand/sentrava-mark.png'

/**
 * SENTRAVA brand mark: the yellow hard-hat "S". The yellow never changes.
 * `tone` gives a one-colour version for the few places that need it (for example tiny badges).
 */
export function ShieldMark({ size = 36, className, tone = 'gold', animated = false }: { size?: number; className?: string; tone?: 'gold' | 'mono' | 'light'; animated?: boolean }) {
  const filter = tone === 'mono' ? 'grayscale(1) brightness(1.45)' : tone === 'light' ? 'grayscale(1) brightness(2.3)' : undefined
  return (
    <img
      src={MARK_SRC}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn('brand-mark shrink-0 select-none object-contain', animated && tone === 'gold' && 'brand-mark--animated', className)}
      style={{ width: size, height: size, filter }}
    />
  )
}

/**
 * The name in spaced capitals: the one place in the app that uses letter-spacing.
 * It is drawn in the ink token, so it is dark on a light surface and turns light by itself inside an area
 * marked data-theme="dark" (the side menu, the band on the sign-in pass). `light` asks for the light
 * lettering on a dark surface that is not marked that way.
 */
export function Wordmark({ className, compact = false, light = false }: { className?: string; compact?: boolean; light?: boolean }) {
  return (
    <span
      data-theme={light ? 'dark' : undefined}
      className={cn('font-display font-bold leading-none text-ink', compact ? 'text-meta' : 'text-body', className)}
      // The negative margin takes back the space that letter-spacing adds after the last letter.
      style={{ letterSpacing: '0.2em', marginRight: '-0.2em' }}
    >
      SENTRAVA
    </span>
  )
}

/** The mark with the name beside it and, where there is room for it, one line saying what SENTRAVA is for. */
export function BrandLockup({ compact = false, light = false, size = 34, subtitle = false, animated = true, className }: { compact?: boolean; light?: boolean; size?: number; subtitle?: boolean; animated?: boolean; className?: string }) {
  return (
    <div data-theme={light ? 'dark' : undefined} className={cn('flex min-w-0 items-center gap-2.5', className)}>
      <ShieldMark size={size} animated={animated} />
      <div className="flex min-w-0 flex-col justify-center">
        <Wordmark compact={compact} className="self-start" />
        {subtitle && !compact && <span className="mt-1 truncate text-meta font-medium leading-tight text-ink-3">Construction safety</span>}
      </div>
    </div>
  )
}

/** A full-page "please wait" for the few seconds before the app can draw anything. */
export function BrandedLoader({ label = 'Opening SENTRAVA', sublabel = 'This takes a few seconds.' }: { label?: string; sublabel?: string }) {
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-canvas p-6 text-ink" role="status" aria-live="polite">
      <div className="flex flex-col items-center text-center">
        <ShieldMark size={72} />
        <Wordmark className="mt-5 text-h3" />
        <div className="mt-8 h-1 w-44 overflow-hidden rounded-xs bg-line" aria-hidden="true">
          <div className="h-full w-1/3 bg-ink-2" style={{ animation: 'splash-bar 1.1s ease-in-out infinite' }} />
        </div>
        <div className="mt-4 text-body font-medium text-ink">{label}…</div>
        <div className="mt-1 text-label text-ink-3">{sublabel}</div>
      </div>
    </div>
  )
}
