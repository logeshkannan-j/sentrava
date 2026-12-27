import { formatSiteTime } from '../../lib/permit-format'
import type { PermitStep } from '../../lib/permit-types'
import { cn, type Tone } from '../../lib/utils'
import { SignMark } from '../ui/primitives'

const stateLabel: Record<PermitStep['state'], string> = {
  done: 'Done', current: 'Current step', upcoming: 'Not started', skipped: 'Not done', paused: 'On hold',
}

/** Sign shape for each step: green square done, blue disc to do now, grey ring not started, red octagon on hold. */
const stateTone: Record<PermitStep['state'], Tone> = {
  done: 'success', current: 'info', upcoming: 'neutral', skipped: 'neutral', paused: 'critical',
}

/**
 * The six steps of a permit, by name: three to a row on a phone, all six in one row on a wide screen. A finished step
 * also shows who signed it and when (on wider screens; the History tab has it on a phone).
 */
export function PermitStepper({ steps, timeZone, className }: { steps: PermitStep[]; timeZone: string; className?: string }) {
  return (
    <ol aria-label="Permit steps" className={cn('grid grid-cols-3 lg:grid-cols-6', className)}>
      {steps.map((step, index) => {
        const current = step.state === 'current' || step.state === 'paused'
        return (
          <li
            key={step.key}
            aria-current={current ? 'step' : undefined}
            className={cn(
              'flex min-w-0 items-start gap-2 px-3 py-2.5 sm:px-4',
              step.state === 'current' && 'bg-info-soft',
              step.state === 'paused' && 'bg-critical-soft',
            )}
          >
            <SignMark tone={stateTone[step.state]} size={12} className="mt-[0.3rem]" />
            <span className="min-w-0">
              <span className={cn('block text-label leading-snug sm:text-ui', current ? 'font-semibold text-ink' : step.state === 'done' ? 'font-medium text-ink' : 'font-medium text-ink-2', step.state === 'skipped' && 'line-through')}>
                <span className="tabular text-ink-3">{index + 1}. </span>{step.label}
              </span>
              <span className="sr-only">{stateLabel[step.state]}</span>
              {step.signer && (
                <span className="mt-0.5 hidden truncate text-meta text-ink-3 sm:block" title={`${step.signer.name}, ${formatSiteTime(step.signer.at, timeZone)}`}>
                  {step.signer.name}, {formatSiteTime(step.signer.at, timeZone, { year: false })}
                </span>
              )}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
