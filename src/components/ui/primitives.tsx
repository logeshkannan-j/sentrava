import { cva, type VariantProps } from 'class-variance-authority'
import { Loader2 } from 'lucide-react'
import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import { cn, type Tone } from '../../lib/utils'

/*
 * Buttons. The blue one (variant="primary") is the next thing to do on a screen: use it once per view.
 * Everything else is a quiet outline or plain text. Heights: xs 32 · sm 36 · md 40 · lg 48 px.
 */
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-semibold transition-colors duration-150 select-none disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
  {
    variants: {
      variant: {
        primary: 'bg-action text-on-action hover:bg-action-hover',
        secondary: 'border border-line-strong bg-surface text-ink hover:bg-surface-2',
        ghost: 'text-ink-2 hover:bg-surface-3 hover:text-ink',
        outline: 'border border-line-strong bg-transparent text-ink hover:border-action hover:text-action',
        danger: 'bg-critical text-on-critical hover:opacity-90',
        success: 'bg-success text-on-success hover:opacity-90',
        dark: 'border border-white/15 bg-sidebar text-white hover:brightness-125',
      },
      size: {
        xs: 'h-8 px-2.5 text-label',
        sm: 'h-9 px-3 text-label',
        md: 'h-10 px-4 text-ui',
        lg: 'h-12 px-5 text-body',
        icon: 'size-10 p-0',
        'icon-sm': 'size-9 p-0',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
)

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  loading?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ className, variant, size, loading, icon, children, disabled, type = 'button', ...props }, ref) {
  return (
    <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...props}>
      {loading ? <Loader2 size={16} className="animate-spin" /> : icon}
      {children}
    </button>
  )
})

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }>(function IconButton({ className, label, active, children, type = 'button', ...props }, ref) {
  return (
    <button ref={ref} type={type} aria-label={label} title={label} className={cn('inline-grid size-10 shrink-0 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink disabled:pointer-events-none disabled:opacity-40', active && 'bg-info-soft text-action', className)} {...props}>
      {children}
    </button>
  )
})

/*
 * Status is shown the way a safety sign shows it: by shape as well as colour, so it still reads in
 * grey print, in bright sun, and for people who cannot tell red from green.
 *
 *   blue disc      something to do            (tone "gold" or "info")
 *   amber triangle caution, due soon          (tone "warning")
 *   green square   safe, done, approved       (tone "success")
 *   red octagon    stop, danger, overdue      (tone "critical")
 *   violet diamond for information only       (tone "violet")
 *   grey ring      nothing yet, not started   (tone "neutral")
 */
const signColor: Record<Tone, string> = {
  neutral: 'text-ink-3',
  gold: 'text-action',
  info: 'text-action',
  success: 'text-success',
  warning: 'text-warning',
  critical: 'text-critical',
  violet: 'text-violet',
}

export function SignMark({ tone = 'neutral', size = 10, className }: { tone?: Tone; size?: number; className?: string }) {
  const shape =
    tone === 'success' ? <rect x="1" y="1" width="8" height="8" rx="1" />
    : tone === 'warning' ? <path d="M5 .8 9.6 9H.4z" />
    : tone === 'critical' ? <><path d="M3.1.5h3.8l2.6 2.6v3.8L6.9 9.5H3.1L.5 6.9V3.1z" /><rect x="2.3" y="4.2" width="5.4" height="1.6" fill="var(--on-critical)" /></>
    : tone === 'violet' ? <path d="M5 .4 9.6 5 5 9.6.4 5z" />
    : tone === 'neutral' ? <circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.8" />
    : <circle cx="5" cy="5" r="4.4" />
  return (
    <svg viewBox="0 0 10 10" width={size} height={size} className={cn('shrink-0', signColor[tone], className)} fill="currentColor" aria-hidden="true">
      {shape}
    </svg>
  )
}

const badgeTint: Record<Tone, string> = {
  neutral: 'bg-surface-3',
  gold: 'bg-info-soft',
  info: 'bg-info-soft',
  success: 'bg-success-soft',
  warning: 'bg-warning-soft',
  critical: 'bg-critical-soft',
  violet: 'bg-violet-soft',
}

/** A status tag: the sign shape carries the colour, the words stay in normal ink so they are easy to read. */
export function Badge({ tone = 'neutral', children, className, dot = false, icon }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean; icon?: ReactNode }) {
  const showMark = !icon && (dot || tone !== 'neutral')
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-meta font-semibold leading-5 text-ink', badgeTint[tone], className)}>
      {icon && <span className={cn('inline-flex shrink-0', signColor[tone])}>{icon}</span>}
      {showMark && <SignMark tone={tone} size={9} />}
      {children}
    </span>
  )
}

export function Card({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('surface', className)} {...props}>{children}</div>
}

/* `eyebrow` is accepted for older call sites but no longer drawn: the side menu already says where you are. */
export function SectionHeading({ title, description, actions, className }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="font-display text-title font-semibold leading-tight text-ink">{title}</h2>
        {description && <p className="mt-1 max-w-[70ch] text-ui leading-relaxed text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function PageHeader({ title, description, actions, children }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0 sm:min-w-[18rem] sm:flex-1">
          <h1 className="font-display text-h2 font-bold leading-[1.05] text-ink sm:text-h1">{title}</h1>
          {description && <p className="mt-2 max-w-[70ch] text-body leading-relaxed text-ink-2">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

export function Separator({ className }: { className?: string }) {
  return <div className={cn('h-px w-full bg-line', className)} role="separator" />
}

const barColor: Record<Tone, string> = { neutral: 'bg-ink-3', gold: 'bg-action', success: 'bg-success', warning: 'bg-warning', critical: 'bg-critical', info: 'bg-action', violet: 'bg-violet' }

export function ProgressBar({ value, tone = 'gold', className, label }: { value: number; tone?: Tone; className?: string; label?: string }) {
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-xs bg-surface-3', className)} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} aria-label={label}>
      <div className={cn('h-full transition-[width] duration-500 ease-out', barColor[tone])} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-sm border border-line bg-surface-2 px-1.5 font-sans text-micro font-semibold text-ink-2">{children}</kbd>
}
