import { ArrowRight, Check, ChevronDown, CircleDashed, Clock3, Hourglass, Lock, Repeat, Workflow } from 'lucide-react'
import { useId, useState } from 'react'
import type { WorkflowAction } from '../../lib/types'
import { cn, formatDate, formatDateTime, formatRelative, statusTone } from '../../lib/utils'
import type { RecordWorkflow, WorkflowHistoryItem, WorkflowProcedure, WorkflowStep, WorkflowStepAction } from '../../lib/workflow-types'
import { Badge, Button, ProgressBar } from '../ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../ui/states'

/** Workflow tab of the record view: the step you are on, what to do, the next actions and every step of the procedure. */
export function WorkflowPanel({ workflow, loading, error, onRetry, readOnly, onStepAction, onBuiltinAction }: {
  workflow?: RecordWorkflow
  loading: boolean
  error?: Error | null
  onRetry: () => void
  readOnly: boolean
  onStepAction: (action: WorkflowStepAction) => void
  onBuiltinAction: (action: WorkflowAction) => void
}) {
  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="surface-flat p-4"><Skeleton className="h-3 w-24" /><Skeleton className="mt-3 h-5 w-48" /><Skeleton className="mt-4 h-2 w-full" /></div>
        {[...Array(4)].map((_, index) => <div key={index} className="flex items-center gap-3"><Skeleton className="size-7 rounded-full" /><Skeleton className="h-3 w-40" /></div>)}
      </div>
    )
  }
  if (error || !workflow) return <ErrorState message={error?.message ?? 'The workflow could not be loaded.'} onRetry={onRetry} />
  if (!workflow.available) {
    return <EmptyState icon={<Workflow size={21} />} title="No workflow steps" description={workflow.notice} className="rounded-xl border border-line-soft bg-surface-2/40" />
  }

  const current = workflow.current
  const currentStep = workflow.steps.find((step) => step.status === 'current')
  const progress = workflow.totalSteps ? Math.round(((workflow.finished ? workflow.totalSteps : Math.max(0, (workflow.stepIndex ?? 1) - 1)) / workflow.totalSteps) * 100) : 0
  const run = (action: WorkflowStepAction) => {
    if (action.kind === 'builtin') onBuiltinAction({ action: action.action, to: action.to, evidence: action.evidence.map((item) => item.key), reason: action.reason })
    else onStepAction(action)
  }

  return (
    <div className="space-y-4">
      {readOnly && <InlineAlert tone="warning">All projects are shown, so this record is read-only. Pick one project at the top to work on it.</InlineAlert>}
      {workflow.notice && <InlineAlert tone="info">{workflow.notice}</InlineAlert>}

      <section aria-labelledby="wf-now" className="surface-flat overflow-hidden">
        <div className="border-b border-line-soft bg-surface-2/50 px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="eyebrow">{workflow.finished ? 'Finished' : `Step ${workflow.stepIndex} of ${workflow.totalSteps}`}</span>
            {workflow.cycle && <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-ink-3"><Repeat size={11} aria-hidden />Repeats at each review or check</span>}
          </div>
          <h3 id="wf-now" className="mt-1 flex flex-wrap items-center gap-2 text-[16px] font-bold text-ink">
            {current ? current.label : workflow.status}
            {current && current.label !== workflow.status && <Badge tone={statusTone(workflow.status)} className="!text-[10px]">{workflow.status}</Badge>}
          </h3>
          <ProgressBar value={progress} tone={workflow.finished ? 'success' : 'gold'} className="mt-3" label={`${progress}% of the steps done`} />
          {workflow.purpose && <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink-3">{workflow.purpose}</p>}
        </div>

        <div className="space-y-4 px-4 py-4">
          {current?.note && <InlineAlert tone="warning">{current.note}</InlineAlert>}
          {currentStep?.procedure && <ProcedureBlock procedure={currentStep.procedure} heading={workflow.finished ? 'What this means' : 'What to do now'} />}
          <NextActions workflow={workflow} readOnly={readOnly} onRun={run} />
        </div>
      </section>

      <section aria-labelledby="wf-steps">
        <div className="mb-2 flex items-center justify-between">
          <h3 id="wf-steps" className="eyebrow">All steps</h3>
          <span className="text-[10.5px] text-ink-3">Tap a step to see its procedure</span>
        </div>
        <ol className="relative space-y-1.5">
          {workflow.steps.map((step, index) => <StepItem key={step.step} step={step} last={index === workflow.steps.length - 1} finished={Boolean(workflow.finished)} />)}
        </ol>
      </section>
    </div>
  )
}

function ProcedureBlock({ procedure, heading }: { procedure: WorkflowProcedure; heading: string }) {
  return (
    <div className="space-y-3">
      {procedure.do.length > 0 && (
        <div>
          <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-3">{heading}</div>
          <ol className="space-y-1.5">
            {procedure.do.map((line, index) => (
              <li key={line} className="flex gap-2.5 text-[12.5px] leading-relaxed text-ink">
                <span className="mt-[1px] grid size-[18px] shrink-0 place-items-center rounded-full bg-gold-soft text-[10px] font-bold text-gold" aria-hidden>{index + 1}</span>
                <span>{line}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {(procedure.evidence.length > 0 || procedure.who.length > 0) && (
        <dl className="grid gap-2 text-[11.5px] sm:grid-cols-2">
          {procedure.who.length > 0 && (
            <div className="rounded-lg border border-line-soft bg-surface-2/50 px-3 py-2">
              <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-3">Who does this</dt>
              <dd className="mt-0.5 font-semibold text-ink">{procedure.who.join(', ')}</dd>
            </div>
          )}
          {procedure.evidence.length > 0 && (
            <div className="rounded-lg border border-line-soft bg-surface-2/50 px-3 py-2">
              <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-3">Keep as proof</dt>
              <dd className="mt-0.5 text-ink">{procedure.evidence.join(' · ')}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  )
}

function NextActions({ workflow, readOnly, onRun }: { workflow: RecordWorkflow; readOnly: boolean; onRun: (action: WorkflowStepAction) => void }) {
  const mine = workflow.actions.filter((action) => action.mine)
  const others = workflow.actions.filter((action) => !action.mine)
  if (!workflow.actions.length) {
    return workflow.finished
      ? <div className="flex items-center gap-2 rounded-xl border border-success/25 bg-success-soft px-3.5 py-2.5 text-[12px] font-semibold text-success"><Check size={14} aria-hidden />All steps are done.</div>
      : <p className="text-[12px] text-ink-3">There is no next step from here.</p>
  }
  return (
    <div className="space-y-2.5">
      <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Next step</div>
      {mine.map((action) => (
        <div key={action.action} className="rounded-xl border border-line bg-surface p-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-bold text-ink">
                {action.label}
                <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-ink-3"><ArrowRight size={10} className="text-gold" aria-hidden />{action.toLabel}</span>
              </div>
              <ActionNeeds action={action} />
            </div>
            <Button
              size="sm"
              variant={action.tone === 'danger' ? 'danger' : action.tone === 'neutral' ? 'secondary' : 'primary'}
              disabled={readOnly || !action.allowed}
              onClick={() => onRun(action)}
              className="shrink-0"
              aria-describedby={action.blocked ? `wf-blocked-${action.action}` : undefined}
            >
              {action.label}
            </Button>
          </div>
          {action.blocked && (
            <p id={`wf-blocked-${action.action}`} className="mt-2 flex items-start gap-1.5 rounded-lg bg-warning-soft px-2.5 py-1.5 text-[11.5px] font-medium text-warning">
              <Lock size={12} className="mt-0.5 shrink-0" aria-hidden />{action.blocked}
            </p>
          )}
        </div>
      ))}
      {others.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-dashed border-line px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink-2">
          <Hourglass size={13} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <span>
            {mine.length ? 'Other steps: ' : 'Waiting for '}
            {others.map((action, index) => (
              <span key={action.action}>{index > 0 && '; '}<span className="font-semibold text-ink">{action.label}</span> — done by {action.who.join(' or ') || 'another team'}</span>
            ))}
          </span>
        </div>
      )}
    </div>
  )
}

function ActionNeeds({ action }: { action: WorkflowStepAction }) {
  const items: Array<{ text: string; tone: 'warning' | 'neutral' }> = []
  if (action.missing.length) items.push({ text: `Fill in: ${action.missing.join(', ')}`, tone: 'warning' })
  if (action.evidence.length) items.push({ text: `${action.evidence.length} confirmation${action.evidence.length === 1 ? '' : 's'}`, tone: 'neutral' })
  if (action.reason) items.push({ text: 'Note needed', tone: 'neutral' })
  if (!items.length) return null
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {items.map((item) => (
        <span key={item.text} className={cn('rounded-md px-1.5 py-0.5 text-[10px] font-semibold', item.tone === 'warning' ? 'bg-warning-soft text-warning' : 'bg-surface-3 text-ink-2')}>{item.text}</span>
      ))}
    </div>
  )
}

const stepStatusText: Record<WorkflowStep['status'], string> = { done: 'Done', current: 'Current step', upcoming: 'To do', skipped: 'Not needed' }

function StepItem({ step, last, finished }: { step: WorkflowStep; last: boolean; finished: boolean }) {
  const [open, setOpen] = useState(false)
  // On a finished record the current step is the end point: show it as reached, not as work to do.
  const reached = finished && step.status === 'current' && step.tone !== 'bad'
  const panelId = useId()
  const hasDetails = Boolean(step.procedure?.do.length || step.procedure?.evidence.length)
  return (
    <li className="relative pl-10">
      {!last && <span className={cn('absolute left-[13px] top-8 bottom-[-6px] w-px', step.status === 'done' ? 'bg-success/40' : 'bg-line')} aria-hidden />}
      <span
        className={cn(
          'absolute left-0 top-1.5 grid size-7 place-items-center rounded-full border text-[11px] font-bold',
          step.status === 'done' && 'border-success/40 bg-success-soft text-success',
          step.status === 'current' && !reached && (step.tone === 'bad' ? 'border-critical bg-critical-soft text-critical ring-4 ring-critical/15' : 'border-gold-bright bg-gold-soft text-gold ring-4 ring-gold-bright/15'),
          reached && 'border-success/40 bg-success-soft text-success ring-4 ring-success/15',
          step.status === 'upcoming' && 'border-line bg-surface-2 text-ink-3',
          step.status === 'skipped' && 'border-dashed border-line bg-transparent text-ink-3',
        )}
        aria-hidden
      >
        {step.status === 'done' || reached ? <Check size={13} strokeWidth={3} /> : step.status === 'skipped' ? <CircleDashed size={13} /> : step.step}
      </span>
      <div className={cn('rounded-xl border', step.status === 'current' ? (reached ? 'border-success/30 bg-surface' : 'border-gold-bright/35 bg-surface') : 'border-transparent')}>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls={panelId}
          disabled={!hasDetails}
          className="flex w-full items-start justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors enabled:hover:bg-surface-2/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gold"
        >
          <span className="min-w-0">
            <span className={cn('block text-[12.5px] font-bold', step.status === 'skipped' ? 'text-ink-3' : 'text-ink')}>{step.label}</span>
            <span className="mt-0.5 block text-[10.5px] text-ink-3">
              <span className="sr-only">Step {step.step}: </span>{finished && step.status === 'current' ? 'Finished' : stepStatusText[step.status]}{step.optional && step.status === 'upcoming' ? ' · only if needed' : ''}
              {step.doneBy && <> · {step.doneBy.label} by <span className="font-semibold text-ink-2">{step.doneBy.actorId}</span> ({step.doneBy.roleLabel}) · <time dateTime={step.doneBy.at} title={formatDateTime(step.doneBy.at)}>{formatRelative(step.doneBy.at)}</time></>}
            </span>
          </span>
          {hasDetails && <ChevronDown size={15} className={cn('mt-0.5 shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} aria-hidden />}
        </button>
        {open && hasDetails && step.procedure && (
          <div id={panelId} className="px-3 pb-3 pt-1">
            <ProcedureBlock procedure={step.procedure} heading="Procedure" />
          </div>
        )}
      </div>
    </li>
  )
}

/** Full step history with plain labels, the details filled in and the confirmations ticked. */
export function WorkflowHistoryList({ items }: { items: WorkflowHistoryItem[] }) {
  if (!items.length) {
    return <EmptyState icon={<Clock3 size={21} />} title="No steps recorded yet" description="Every workflow step will be listed here with who did it and when." className="rounded-xl border border-line-soft bg-surface-2/40" />
  }
  return (
    <ol className="space-y-3" aria-label="Workflow history, newest first">
      {items.map((item, index) => (
        <li key={item.id} className={cn('rounded-xl border bg-surface p-3.5', index === 0 ? 'border-gold-bright/30' : 'border-line-soft')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12.5px] font-bold text-ink">{item.label}</span>
              <span className="inline-flex items-center gap-1">
                <Badge tone={statusTone(item.fromStatus)} className="!px-1.5 !py-0 !text-[9.5px]">{item.fromLabel}</Badge>
                <ArrowRight size={10} className="text-gold" aria-label="to" />
                <Badge tone={statusTone(item.toStatus)} className="!px-1.5 !py-0 !text-[9.5px]">{item.toLabel}</Badge>
              </span>
            </div>
            <time className="text-[10px] font-medium text-ink-3" dateTime={item.at} title={formatDateTime(item.at)}>{formatRelative(item.at)}</time>
          </div>
          <div className="mt-1.5 text-[11px] text-ink-2">
            <span className="font-semibold text-ink">{item.actorId}</span> · {item.roleLabel} · {formatDateTime(item.at)}
          </div>
          {item.reason && <p className="mt-2 rounded-lg border border-line-soft bg-surface-2/60 px-2.5 py-2 text-[11.5px] leading-relaxed text-ink-2">{item.reason}</p>}
          {item.details.length > 0 && (
            <dl className="mt-2 grid gap-x-3 gap-y-1 rounded-lg border border-line-soft px-2.5 py-2 text-[11px] sm:grid-cols-[auto_1fr]">
              {item.details.map((detail) => (
                <div key={detail.key} className="contents">
                  <dt className="font-bold text-ink-2">{detail.label}</dt>
                  <dd className="break-words text-ink">{/^\d{4}-\d{2}-\d{2}$/.test(detail.value) ? formatDate(detail.value) : detail.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {(item.confirmations.length > 0 || item.workerCode) && (
            <ul className="mt-2 flex flex-wrap gap-1" aria-label="Confirmed">
              {item.workerCode && <li className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[9.5px] font-semibold text-ink-2">Worker {item.workerCode}</li>}
              {item.confirmations.map((label) => <li key={label} className="rounded-md bg-success-soft px-1.5 py-0.5 text-[9.5px] font-semibold text-success">✓ {label}</li>)}
            </ul>
          )}
        </li>
      ))}
    </ol>
  )
}
