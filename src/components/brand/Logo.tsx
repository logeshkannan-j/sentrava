import { cn } from '../../lib/utils'

const MARK_SRC = '/brand/sentrava-mark.png'

/**
 * SENTRAVA brand mark — extracted from the uploaded hard-hat "S" logo.
 * The raster mark keeps the original glow; `tone` is retained for the few
 * places that need a monochrome treatment (for example tiny badges).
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

export function Wordmark({ className, compact = false, light = false }: { className?: string; compact?: boolean; light?: boolean }) {
  return (
    <span className={cn('font-display font-bold uppercase leading-none', className)} style={{ letterSpacing: '0.2em' }} aria-label="SENTRAVA">
      <span className={light ? 'text-[#F3F2FB]' : 'text-ink'}>SENTRA</span>
      <span className={light ? 'text-[#8DB9F0]' : 'text-gold'}>{compact ? 'V' : 'VA'}</span>
    </span>
  )
}

export function BrandLockup({ compact = false, light = false, size = 34, subtitle = false, animated = true, className }: { compact?: boolean; light?: boolean; size?: number; subtitle?: boolean; animated?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <ShieldMark size={size} animated={animated} />
      <div className="flex flex-col justify-center">
        <Wordmark light={light} compact={compact} className={cn(compact ? 'text-[13px]' : 'text-[16px]')} />
        {subtitle && !compact && <span className={cn('mt-1 text-[7.5px] font-bold uppercase tracking-[0.24em]', light ? 'text-[#A7B2C8]' : 'text-ink-3')}>Construction Safety &amp; EHS</span>}
      </div>
    </div>
  )
}

export function BrandedLoader({ label = 'Preparing your safety command centre', sublabel = 'Loading SENTRAVA…' }: { label?: string; sublabel?: string }) {
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center overflow-hidden bg-[#F2F1FA] text-[#1F2438]" role="status" aria-live="polite">
      <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-40" />
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[540px] w-[540px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-80" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.32), rgba(245,182,158,.12) 46%, transparent 68%)' }} />
      <div className="relative flex flex-col items-center text-center">
        <div className="relative grid size-28 place-items-center rounded-[32px] border border-white/70 bg-white/70 shadow-[0_30px_80px_-30px_rgba(47,101,157,.45)] backdrop-blur">
          <span className="absolute inset-0 rounded-[32px] border border-[#8DB9F0]/40 animate-pulse-soft" />
          <ShieldMark size={78} animated />
        </div>
        <div className="mt-6 font-display text-[25px] font-bold uppercase leading-none tracking-[0.32em] pl-[0.32em] text-[#1F2438]">
          SENTRA<span className="text-[#2F659D]">VA</span>
        </div>
        <div className="mt-3 text-[9.5px] font-bold uppercase tracking-[0.28em] text-[#4B6F99]">Construction Safety &amp; EHS Intelligence</div>
        <div className="mt-9 flex flex-col items-center gap-2">
          <div className="h-[3px] w-48 overflow-hidden rounded-full bg-[#DCD9EC]">
            <div className="h-full w-1/3 rounded-full bg-[linear-gradient(90deg,#8DB9F0,#F5B69E)]" style={{ animation: 'splash-bar 1.1s ease-in-out infinite' }} />
          </div>
          <div className="text-xs font-medium text-[#4E5873]">{label}…</div>
          <div className="text-[11px] text-[#727C97]">{sublabel}</div>
        </div>
      </div>
      <div className="absolute bottom-7 text-[10px] uppercase tracking-[0.24em] text-[#7D86A0]">Safety-first construction intelligence</div>
    </div>
  )
}
