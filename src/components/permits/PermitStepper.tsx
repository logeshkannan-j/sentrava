import { Check, Pause, X } from 'lucide-react'
import { formatSiteTime } from '../../lib/permit-format'
import type { PermitStep } from '../../lib/permit-types'
import { cn } from '../../lib/utils'

const stateLabel: Record<PermitStep['state'], string> = {
  done: 'Done', current: 'Current step', upcoming: 'Not started', skipped: 'Not done', paused: 'On hold',
}

export function PermitStepper({ steps, timeZone }: { steps: PermitStep[]; timeZone: string }) {
  return (
    <ol aria-label="Permit progress" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {steps.map((step, index) => {
        const current = step.state === 'current' || step.state === 'paused'
        return (
          <li
            key={step.key}
            aria-current={current ? 'step' : undefined}
            className={cn(
              'relative flex min-w-0 items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-colors',
              step.state === 'done' && 'border-success/30 bg-success-soft/60',
              step.state === 'current' && 'border-gold-bright/60 bg-gold-soft ring-2 ring-gold-bright/25',
              step.state === 'paused' && 'border-critical/40 bg-critical-soft',
              (step.state === 'upcoming' || step.state === 'skipped') && 'border-line bg-surface-2/50',
            )}
          >
            <span
              className={cn(
                'grid size-7 shrink-0 place-items-center rounded-full border text-[11px] font-bold',
                step.state === 'done' && 'border-success bg-success text-white',
                step.state === 'current' && 'border-gold bg-surface text-gold',
                step.state === 'paused' && 'border-critical bg-surface text-critical',
                (step.state === 'upcoming' || step.state === 'skipped') && 'border-line bg-surface text-ink-3',
              )}
              aria-hidden="true"
            >
              {step.state === 'done' ? <Check size={14} strokeWidth={3} /> : step.state === 'paused' ? <Pause size={12} /> : step.state === 'skipped' ? <X size={12} /> : index + 1}
            </span>
            <span className="min-w-0">
              <span className={cn('block truncate text-[12.5px] font-bold', step.state === 'skipped' ? 'text-ink-3 line-through' : 'text-ink')}>{step.label}</span>
              <span className="block truncate text-[10.5px] text-ink-3">{step.who}</span>
              <span className="sr-only">{stateLabel[step.state]}</span>
              {step.signer && (
                <span className="mt-0.5 block truncate text-[10.5px] font-semibold text-success" title={`${step.signer.name} · ${formatSiteTime(step.signer.at, timeZone)}`}>
                  {step.signer.name} · {formatSiteTime(step.signer.at, timeZone, { year: false })}
                </span>
              )}
              {!step.signer && step.state === 'done' && <span className="mt-0.5 block truncate text-[10.5px] text-ink-3">Recorded in history</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
