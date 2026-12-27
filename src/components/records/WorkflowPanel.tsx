import { ArrowRight, ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import { cn, formatDate, formatDateTime, formatRelative, statusTone } from '../../lib/utils'
import type { RecordWorkflow, WorkflowHistoryItem, WorkflowProcedure, WorkflowStep } from '../../lib/workflow-types'
import { Badge, SignMark } from '../ui/primitives'
import { ErrorState, InlineAlert, Skeleton } from '../ui/states'

/** "A, B or C": the roles that may do a step. */
const anyOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0] ?? '')

/**
 * The Steps tab of a record: the step it is on and what to do there, what can happen next and who may do it, and
 * every step of the procedure. The buttons that run a step are at the foot of the record, not here.
 */
export function WorkflowPanel({ workflow, loading, error, onRetry }: {
  workflow?: RecordWorkflow
  loading: boolean
  error?: Error | null
  onRetry: () => void
}) {
  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-5 w-48" />
        {[...Array(4)].map((_, index) => <div key={index} className="flex items-center gap-3"><Skeleton className="size-4 shrink-0 rounded-full" /><Skeleton className="h-3 w-40" /></div>)}
      </div>
    )
  }
  if (error || !workflow) return <ErrorState message={error?.message ?? 'The steps could not be loaded.'} onRetry={onRetry} compact />
  if (!workflow.available) return null

  const current = workflow.current
  const currentStep = workflow.steps.find((step) => step.status === 'current')

  return (
    <div className="space-y-6">
      <section aria-labelledby="wf-now" className="space-y-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 id="wf-now" className="font-display text-sub font-semibold leading-snug text-ink">{current ? current.label : workflow.status}</h3>
          <span className="tabular text-label text-ink-3">{workflow.finished ? 'All steps done' : `Step ${workflow.stepIndex} of ${workflow.totalSteps}`}</span>
        </div>
        {workflow.notice && <InlineAlert tone="info">{workflow.notice}</InlineAlert>}
        {current?.note && <InlineAlert tone="warning">{current.note}</InlineAlert>}
        {currentStep?.procedure && <Procedure procedure={currentStep.procedure} heading={workflow.finished ? undefined : 'What to do now'} showWho={workflow.actions.length === 0} />}
      </section>

      {workflow.actions.length > 0 && (
        <section aria-labelledby="wf-next">
          <h3 id="wf-next" className="text-label font-semibold text-ink-2">{workflow.actions.length === 1 ? 'Next step' : 'What can happen next'}</h3>
          <ul className="mt-1 divide-y divide-line-soft">
            {workflow.actions.map((action) => (
              <li key={action.action} className="py-2.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ui text-ink">
                  <span className="font-semibold">{action.label}</span>
                  <ArrowRight size={13} className="text-ink-3" aria-label="moves it to" />
                  <span>{action.toLabel}</span>
                </div>
                <p className="mt-0.5 text-label leading-snug text-ink-2">
                  {action.blocked ?? `Done by ${anyOf(action.who) || 'another team'}.`}
                  {action.missing.length > 0 && <> Fill in first: {action.missing.join(', ')}.</>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="wf-steps">
        <h3 id="wf-steps" className="text-label font-semibold text-ink-2">All steps</h3>
        <ol className="mt-1.5 space-y-0.5">
          {workflow.steps.map((step, index) => <StepItem key={step.step} step={step} finished={Boolean(workflow.finished)} last={index === workflow.steps.length - 1} />)}
        </ol>
      </section>
    </div>
  )
}

/** What a step asks for. `showWho` is off where the list of next steps under it already names who does each one. */
function Procedure({ procedure, heading, showWho = true }: { procedure: WorkflowProcedure; heading?: string; showWho?: boolean }) {
  const who = showWho ? procedure.who : []
  if (!procedure.do.length && !who.length && !procedure.evidence.length) return null
  return (
    <div className="space-y-2.5">
      {procedure.do.length > 0 && (
        <div>
          {heading && <div className="mb-1 text-label font-semibold text-ink-2">{heading}</div>}
          <ol className="space-y-1.5">
            {procedure.do.map((line, index) => (
              <li key={line} className="flex gap-2 text-ui leading-relaxed text-ink">
                <span className="tabular w-5 shrink-0 text-ink-3" aria-hidden="true">{index + 1}.</span>
                <span>{line}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {(who.length > 0 || procedure.evidence.length > 0) && (
        <dl className="space-y-1 text-label leading-snug">
          {who.length > 0 && <div className="flex gap-1.5"><dt className="shrink-0 text-ink-3">Done by</dt><dd className="text-ink">{who.join(', ')}</dd></div>}
          {procedure.evidence.length > 0 && <div className="flex gap-1.5"><dt className="shrink-0 text-ink-3">Keep as proof</dt><dd className="text-ink">{procedure.evidence.join(', ')}</dd></div>}
        </dl>
      )}
    </div>
  )
}

/** The words under a step's name. A step still to come says nothing: its grey ring already shows it. */
const stepStatusText: Record<WorkflowStep['status'], string> = { done: 'Done', current: 'Now', upcoming: '', skipped: 'Not needed' }

function StepItem({ step, finished, last }: { step: WorkflowStep; finished: boolean; last: boolean }) {
  const [open, setOpen] = useState(false)
  // On a finished record the current step is the end point: show it as reached, not as work to do.
  const reached = finished && step.status === 'current' && step.tone !== 'bad'
  const panelId = useId()
  const now = step.status === 'current' && !reached
  // The step the record is on has its procedure at the top of the tab, so it does not open here.
  const hasDetails = !now && Boolean(step.procedure?.do.length || step.procedure?.evidence.length)
  const statusText = [finished && step.status === 'current' ? 'Finished' : stepStatusText[step.status], step.optional && step.status === 'upcoming' ? 'Only if needed' : ''].filter(Boolean).join(', ')
  const tone = step.status === 'done' || reached ? 'success' : step.status === 'current' ? (step.tone === 'bad' ? 'critical' : 'info') : 'neutral'
  return (
    <li className="relative">
      {!last && <span className="pointer-events-none absolute -bottom-3 left-[18px] top-[30px] w-px bg-line" aria-hidden="true" />}
      <div className={cn('rounded-lg', now && 'bg-info-soft')}>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={hasDetails ? open : undefined}
          aria-controls={hasDetails ? panelId : undefined}
          disabled={!hasDetails}
          className="flex min-h-10 w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors enabled:hover:bg-surface-2 disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
        >
          <SignMark tone={tone} size={13} className="mt-[0.4rem]" />
          <span className="min-w-0 flex-1">
            <span className={cn('block text-ui', now ? 'font-semibold' : 'font-medium', step.status === 'skipped' || step.status === 'upcoming' ? 'text-ink-2' : 'text-ink')}>{step.label}</span>
            {(statusText || step.doneBy) && (
              <span className="block text-meta leading-snug text-ink-3">
                {statusText}
                {step.doneBy && <>{statusText && ', '}{step.doneBy.actorId} ({step.doneBy.roleLabel}), <time dateTime={step.doneBy.at} title={formatDateTime(step.doneBy.at)}>{formatRelative(step.doneBy.at)}</time></>}
              </span>
            )}
          </span>
          {hasDetails && <ChevronDown size={16} className={cn('mt-1 shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} aria-hidden="true" />}
        </button>
        {open && hasDetails && step.procedure && (
          <div id={panelId} className="pb-3 pl-10 pr-3 pt-1">
            <Procedure procedure={step.procedure} />
          </div>
        )}
      </div>
    </li>
  )
}

/** Every step taken so far, newest first: who did it and when, the details filled in and the confirmations ticked. */
export function WorkflowHistoryList({ items }: { items: WorkflowHistoryItem[] }) {
  if (!items.length) return <p className="text-ui text-ink-2">No steps have been recorded yet.</p>
  return (
    <ol aria-label="History, newest first">
      {items.map((item, index) => (
        <li key={item.id} className="relative pb-5 pl-7 last:pb-0">
          {index < items.length - 1 && <span className="absolute bottom-0 left-[6px] top-5 w-px bg-line" aria-hidden="true" />}
          <SignMark tone={index === 0 ? 'info' : 'neutral'} size={13} className="absolute left-0 top-[5px]" />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-ui font-semibold text-ink">{item.label}</span>
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <Badge tone={statusTone(item.fromStatus)}>{item.fromLabel}</Badge>
              <ArrowRight size={12} className="text-ink-3" aria-label="to" />
              <Badge tone={statusTone(item.toStatus)}>{item.toLabel}</Badge>
            </span>
          </div>
          <div className="mt-1 text-label text-ink-2">
            {item.actorId}, {item.roleLabel}, <time dateTime={item.at}>{formatDateTime(item.at)}</time>
          </div>
          {item.reason && <p className="mt-1.5 max-w-[70ch] text-ui leading-relaxed text-ink">{item.reason}</p>}
          {item.details.length > 0 && (
            <dl className="mt-1.5 space-y-0.5 text-label leading-snug">
              {item.details.map((detail) => (
                <div key={detail.key} className="flex flex-wrap gap-x-1.5">
                  <dt className="text-ink-3">{detail.label}:</dt>
                  <dd className="min-w-0 break-words text-ink">{/^\d{4}-\d{2}-\d{2}$/.test(detail.value) ? formatDate(detail.value) : detail.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {(item.confirmations.length > 0 || item.workerCode) && (
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Confirmed">
              {item.workerCode && <li><Badge>Worker {item.workerCode}</Badge></li>}
              {item.confirmations.map((label) => <li key={label}><Badge tone="success" className="whitespace-normal">{label}</Badge></li>)}
            </ul>
          )}
        </li>
      ))}
    </ol>
  )
}
