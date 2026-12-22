import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2, ClipboardCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { transitionRecord } from '../../lib/api'
import type { RecordRow } from '../../lib/types'
import { cn } from '../../lib/utils'
import type { WorkflowProcedure, WorkflowStepAction, WorkflowStepField } from '../../lib/workflow-types'
import { Button } from '../ui/primitives'
import { Checkbox } from '../ui/controls'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { InlineAlert } from '../ui/states'
import { useToast } from '../ui/toast'

const REASON_MIN = 8

function initialValues(fields: WorkflowStepField[]): Record<string, string> {
  return Object.fromEntries(fields.map((field) => [field.key, field.value === null || field.value === undefined ? '' : String(field.value)]))
}

interface StepDialogProps {
  open: boolean
  onClose: () => void
  record: RecordRow
  action: WorkflowStepAction | null
  currentLabel: string
  procedure?: WorkflowProcedure | null
  onDone?: () => void
}

/** Dialog for one workflow step: the tick-box confirmations, the details the step needs and the note. */
export function WorkflowStepDialog(props: StepDialogProps) {
  const [submitting, setSubmitting] = useState(false)
  const { open, onClose, action, record } = props
  if (!action) return null
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose() }}>
      <DialogContent variant="center" className="max-w-[540px]">
        {open && <StepDialogBody key={`${action.action}-${record.version}`} {...props} action={action} submitting={submitting} setSubmitting={setSubmitting} />}
      </DialogContent>
    </Dialog>
  )
}

function StepDialogBody({ onClose, record, action, currentLabel, procedure, onDone, submitting, setSubmitting }: StepDialogProps & { action: WorkflowStepAction; submitting: boolean; setSubmitting: (value: boolean) => void }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(action.fields))
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState('')

  const missing = useMemo(() => {
    const items: string[] = []
    for (const field of action.fields) if (field.required && !values[field.key]?.trim()) items.push(field.label)
    if (action.evidence.some((item) => !checks[item.key])) items.push(action.evidence.length === 1 ? 'the confirmation' : 'all confirmations')
    if (action.reason && reason.trim().length < REASON_MIN) items.push(action.reasonLabel ? `“${action.reasonLabel}”` : 'a note')
    return items
  }, [action, values, checks, reason])

  const danger = action.tone === 'danger'

  const submit = async () => {
    setTouched(true)
    if (missing.length || submitting) return
    setSubmitting(true); setError('')
    try {
      const evidence: Record<string, boolean> = {}
      action.evidence.forEach((item) => { evidence[item.key] = true })
      const fields: Record<string, string | number> = {}
      for (const field of action.fields) {
        const value = values[field.key]?.trim() ?? ''
        if (value) fields[field.key] = field.type === 'number' ? Number(value) : value
      }
      await transitionRecord(record.id, {
        action: action.action,
        expectedVersion: record.version,
        reason: reason.trim() || undefined,
        evidence,
        ...(Object.keys(fields).length ? { fields } : {}),
      })
      toast.success(`${record.code}: ${action.label}`, `Now at “${action.toLabel}”. Saved in the history.`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['records'] }),
        queryClient.invalidateQueries({ queryKey: ['record', record.id] }),
        queryClient.invalidateQueries({ queryKey: ['record-history', record.id] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['overview'] }),
        queryClient.invalidateQueries({ queryKey: ['gate'] }),
        queryClient.invalidateQueries({ queryKey: ['audit'] }),
        queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      ])
      onDone?.()
      onClose()
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const setValue = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }))
  const requiredFields = action.fields.filter((field) => field.required)
  const optionalFields = action.fields.filter((field) => !field.required)

  return (
    <>
        <DialogHeader>
          <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-gold"><ClipboardCheck size={12} />Workflow step</div>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{record.code} · {record.name}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-3" aria-label={`Moves from ${currentLabel} to ${action.toLabel}`}>
            <span className="rounded-full border border-line bg-surface-3 px-2.5 py-0.5 text-[11px] font-bold text-ink">{currentLabel}</span>
            <ArrowRight size={14} className="text-gold" aria-hidden />
            <span className={cn('rounded-full border px-2.5 py-0.5 text-[11px] font-bold', danger ? 'border-critical/30 bg-critical-soft text-critical' : 'border-gold-bright/30 bg-gold-soft text-gold')}>{action.toLabel}</span>
          </div>

          {(action.hint || procedure?.do.length) && (
            <div className="rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-3 text-[12px] leading-relaxed text-ink-2">
              {action.hint && <p className="font-semibold text-ink">{action.hint}</p>}
              {!action.hint && procedure && (
                <ol className="list-decimal space-y-0.5 pl-4">
                  {procedure.do.map((line) => <li key={line}>{line}</li>)}
                </ol>
              )}
            </div>
          )}

          {requiredFields.length > 0 && (
            <fieldset className="space-y-3">
              <legend className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Needed for this step</legend>
              {requiredFields.map((field) => <StepField key={field.key} field={field} value={values[field.key] ?? ''} onChange={(value) => setValue(field.key, value)} invalid={touched && !values[field.key]?.trim()} />)}
            </fieldset>
          )}

          {action.evidence.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Confirm before you continue</legend>
              {action.evidence.map((item) => (
                <label key={item.key} className={cn('flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-colors', checks[item.key] ? 'border-success/30 bg-success-soft/60' : touched ? 'border-warning/40 bg-warning-soft/40' : 'border-line bg-surface-2 hover:border-ink-3/40')}>
                  <Checkbox checked={Boolean(checks[item.key])} onCheckedChange={(value) => setChecks((current) => ({ ...current, [item.key]: Boolean(value) }))} className="mt-0.5" aria-label={item.label} />
                  <span className="text-[12px] font-semibold leading-snug text-ink">{item.label}</span>
                </label>
              ))}
            </fieldset>
          )}

          {optionalFields.length > 0 && (
            <fieldset className="space-y-3">
              <legend className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Also useful (optional)</legend>
              {optionalFields.map((field) => <StepField key={field.key} field={field} value={values[field.key] ?? ''} onChange={(value) => setValue(field.key, value)} />)}
            </fieldset>
          )}

          <div>
            <label htmlFor="wf-step-reason" className="label">
              {action.reason ? <>{action.reasonLabel || 'Note'} <span className="text-critical" aria-hidden>*</span></> : 'Note (optional)'}
            </label>
            <textarea
              id="wf-step-reason"
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="field"
              maxLength={500}
              required={action.reason}
              placeholder={action.reason ? 'A short sentence for the history (at least 8 characters).' : 'Anything the next person should know.'}
              aria-invalid={Boolean(action.reason && touched && reason.trim().length < REASON_MIN)}
            />
          </div>

          {touched && missing.length > 0 && (
            <InlineAlert tone="warning" title="Not ready yet">Still needed: {missing.join(', ')}.</InlineAlert>
          )}
          {error && <InlineAlert tone="critical" title="Step not saved">{error}</InlineAlert>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} size="sm" loading={submitting} onClick={() => void submit()} icon={<CheckCircle2 size={14} />}>
            {submitting ? 'Saving…' : action.label}
          </Button>
        </DialogFooter>
    </>
  )
}

function StepField({ field, value, onChange, invalid = false }: { field: WorkflowStepField; value: string; onChange: (value: string) => void; invalid?: boolean }) {
  const id = `wf-step-${field.key}`
  const label = (
    <label htmlFor={id} className="label">
      {field.label}{field.required && <span className="text-critical" aria-hidden>*</span>}
    </label>
  )
  if (field.type === 'select' && field.options) {
    return (
      <div>
        {label}
        <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className="field" required={field.required} aria-invalid={invalid}>
          <option value="">Choose…</option>
          {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </div>
    )
  }
  if (field.type === 'textarea') {
    return (
      <div>
        {label}
        <textarea id={id} rows={3} value={value} onChange={(event) => onChange(event.target.value)} className="field" maxLength={2000} required={field.required} aria-invalid={invalid} />
      </div>
    )
  }
  return (
    <div>
      {label}
      <input
        id={id}
        type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
        inputMode={field.type === 'number' ? 'decimal' : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="field"
        maxLength={field.type === 'text' ? 300 : undefined}
        required={field.required}
        aria-invalid={invalid}
      />
    </div>
  )
}
