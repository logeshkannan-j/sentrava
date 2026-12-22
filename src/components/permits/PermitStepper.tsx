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

export function PermitStepper({ steps, timeZone }: { steps: PermitStep[]; timeZone: string }) {
  return (
    <ol aria-label="Permit progress" className="surface grid grid-cols-1 divide-y divide-line-soft sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-6 lg:divide-x">
      {steps.map((step, index) => {
        const current = step.state === 'current' || step.state === 'paused'
        return (
          <li
            key={step.key}
            aria-current={current ? 'step' : undefined}
            className={cn(
              'flex min-w-0 items-start gap-2.5 px-3.5 py-3',
              step.state === 'current' && 'bg-info-soft',
              step.state === 'paused' && 'bg-critical-soft',
            )}
          >
            <SignMark tone={stateTone[step.state]} size={14} className="mt-1.5" />
            <span className="min-w-0">
              <span className={cn('block text-ui font-semibold', step.state === 'skipped' ? 'text-ink-3 line-through' : 'text-ink')}><span className="tabular mr-1 text-ink-3">{index + 1}.</span>{step.label}</span>
              <span className="block text-meta text-ink-2">{step.who}</span>
              <span className="sr-only">{stateLabel[step.state]}</span>
              {step.signer && (
                <span className="mt-0.5 block text-meta font-semibold text-ink" title={`${step.signer.name}, ${formatSiteTime(step.signer.at, timeZone)}`}>
                  {step.signer.name}, {formatSiteTime(step.signer.at, timeZone, { year: false })}
                </span>
              )}
              {!step.signer && step.state === 'done' && <span className="mt-0.5 block text-meta text-ink-3">Recorded in history</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
