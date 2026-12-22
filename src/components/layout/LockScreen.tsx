import { ArrowRight, EyeOff, Moon, ShieldCheck, Sun } from 'lucide-react'
import { useTheme } from '../../lib/theme'
import { useApp } from '../../lib/app-context'
import { formatDate, roleLabel } from '../../lib/utils'
import { useNow } from '../../lib/hooks'
import { BrandLockup, ShieldMark } from '../brand/Logo'
import { Avatar } from '../ui/states'
import { Button } from '../ui/primitives'

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { resolvedTheme, setTheme } = useTheme()
  const { context } = useApp()
  const now = useNow(15000)
  const date = new Date(now)
  const time = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(date)
  const displayName = context?.name ?? context?.user?.name ?? 'Workspace user'
  const roleText = context?.roleLabel ?? roleLabel(context?.role ?? 'org_admin')
  const departmentText = context?.departmentLabel ?? ''

  return (
    <div className="fixed inset-0 z-[300] flex min-h-dvh flex-col overflow-y-auto bg-canvas text-ink lg:flex-row">
      {/* Brand panel */}
      <div className="relative flex min-h-[300px] flex-1 flex-col justify-between overflow-hidden p-7 sm:p-10 lg:p-14">
        <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-60" />
        <div className="pointer-events-none absolute -right-40 -top-40 size-[560px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.34), transparent 62%)' }} />
        <div className="pointer-events-none absolute -bottom-52 -left-24 size-[520px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(245,182,158,.3), transparent 64%)' }} />
        <ShieldMark size={520} className="pointer-events-none absolute -bottom-36 -right-40 opacity-[0.05]" />

        <div className="relative flex items-center justify-between gap-3">
          <BrandLockup size={38} subtitle />
          <span className="hidden rounded-full border border-line bg-surface/60 px-3 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.2em] text-ink-2 backdrop-blur sm:block">Safety-first EHS Intelligence</span>
        </div>

        <div className="relative mt-10 max-w-xl lg:mt-0">
          <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.24em] text-gold"><span className="h-px w-7 bg-gold-bright/70" />Your Site. Your Team. Your Intelligence.</div>
          <h1 className="mt-4 font-display text-[36px] font-semibold leading-[1.02] tracking-[-0.035em] text-ink sm:text-[52px] lg:text-[60px]">
            One platform.<br />Every risk.<br /><span className="text-gold">Zero compromise.</span>
          </h1>
          <p className="mt-5 max-w-md text-[13px] leading-relaxed text-ink-2 sm:text-[14px]">
            Safety command centre for construction sites — permits, PPE and material requests, observations, workforce, gate movements and reports in one place.
          </p>
          <div className="mt-7 flex flex-wrap gap-2">
            {['76 safety-first registers', '8-step worker onboarding', 'Live gate control', 'Biggie companion · EN / தமிழ் / Tanglish'].map((item) => (
              <span key={item} className="rounded-full border border-line bg-surface/70 px-3 py-1.5 text-[10.5px] font-semibold text-ink-2 backdrop-blur">{item}</span>
            ))}
          </div>
        </div>

        <div className="relative mt-10 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-3">
          <span>Founded &amp; envisioned by Logesh Kannan</span>
          <span className="font-mono tracking-normal normal-case">{formatDate(date.toISOString())} · {time} IST</span>
        </div>
      </div>

      {/* Unlock panel */}
      <div className="relative flex w-full shrink-0 flex-col justify-center border-t border-line bg-surface p-7 sm:p-10 lg:w-[470px] lg:border-l lg:border-t-0 lg:p-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 rounded-full border border-gold-bright/25 bg-gold-soft px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-gold"><EyeOff size={12} />Screen hidden</span>
            <button type="button" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')} className="grid size-9 place-items-center rounded-xl border border-line text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink" aria-label="Toggle colour theme">{resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
          </div>

          <div className="mt-8 flex items-center gap-3.5">
            <Avatar name={displayName} size="lg" className="size-14 text-base" />
            <div className="min-w-0">
              <div className="truncate font-display text-lg font-semibold tracking-tight text-ink">{displayName}</div>
              <div className="truncate text-[11.5px] font-medium text-ink-2">{roleText}{departmentText ? ` · ${departmentText}` : ''}</div>
            </div>
          </div>

          <h2 className="mt-7 font-display text-[26px] font-semibold leading-tight tracking-[-0.03em] text-ink">Welcome back</h2>
          <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">Your screen is hidden, but you are still signed in. Nothing has been lost — your records, conversations and unfinished forms are as you left them.</p>

          <Button variant="primary" size="lg" className="mt-7 w-full" onClick={onUnlock} icon={<ArrowRight size={16} />} autoFocus>Show my screen</Button>

          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-line-soft bg-surface-2/60 px-3.5 py-3 text-[11px] leading-relaxed text-ink-2">
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-success" />
            <span><span className="font-bold text-ink">This only hides the screen</span> from people nearby. It does not sign you out or ask for a password. To leave a shared device, sign out instead.</span>
          </div>
        </div>
      </div>
    </div>
  )
}
