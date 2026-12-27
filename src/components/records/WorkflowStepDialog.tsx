import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { transitionRecord } from '../../lib/api'
import type { RecordRow } from '../../lib/types'
import { cn, statusTone, type Tone } from '../../lib/utils'
import type { WorkflowProcedure, WorkflowStepAction, WorkflowStepField } from '../../lib/workflow-types'
import { Badge, Button } from '../ui/primitives'
import { Checkbox } from '../ui/controls'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { InlineAlert } from '../ui/states'
import { useToast } from '../ui/toast'

const REASON_MIN = 8

/** What a step does to the record's status: where it is now and where it goes. */
export function StatusChange({ from, to, toTone = 'info' }: { from: string; to: string; toTone?: Tone }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1" aria-label={`Moves from ${from} to ${to}`}>
      <Badge tone={statusTone(from)} dot>{from}</Badge>
      <ArrowRight size={14} className="text-ink-3" aria-hidden="true" />
      <Badge tone={toTone} dot>{to}</Badge>
    </div>
  )
}

/** The things a person ticks to confirm before a step. After a try to save, the ones still unticked are marked. */
export function ConfirmList({ items, checks, onChange, flagMissing = false }: {
  items: Array<{ key: string; label: string }>
  checks: Record<string, boolean>
  onChange: (key: string, value: boolean) => void
  flagMissing?: boolean
}) {
  if (!items.length) return null
  return (
    <fieldset>
      <legend className="label">Confirm</legend>
      <div className="-mx-2">
        {items.map((item) => (
          <label key={item.key} className={cn('flex min-h-10 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2', flagMissing && !checks[item.key] && 'bg-warning-soft hover:bg-warning-soft')}>
            <Checkbox checked={Boolean(checks[item.key])} onCheckedChange={(value) => onChange(item.key, Boolean(value))} className="mt-0.5" aria-label={item.label} />
            <span className="text-ui leading-snug text-ink">{item.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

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

/** Dialog for one workflow step: the details the step needs, the tick-box confirmations and the note. */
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
    if (action.evidence.some((item) => !checks[item.key])) items.push(action.evidence.length === 1 ? 'the confirmation' : 'every confirmation')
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
      toast.success(`${record.code} is now “${action.toLabel}”`)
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
  const reasonShort = action.reason && touched && reason.trim().length < REASON_MIN

  return (
    <>
      <DialogHeader>
        <DialogTitle>{action.label}</DialogTitle>
        <DialogDescription>{record.code}, {record.name}</DialogDescription>
        <StatusChange from={currentLabel} to={action.toLabel} toTone={danger ? 'critical' : 'info'} />
      </DialogHeader>
      <DialogBody className="space-y-4">
        {action.hint
          ? <p className="text-ui leading-relaxed text-ink-2">{action.hint}</p>
          : procedure?.do.length ? (
            <ol className="list-decimal space-y-1 pl-5 text-ui leading-relaxed text-ink-2">
              {procedure.do.map((line) => <li key={line}>{line}</li>)}
            </ol>
          ) : null}

        {requiredFields.map((field) => <StepField key={field.key} field={field} value={values[field.key] ?? ''} onChange={(value) => setValue(field.key, value)} invalid={touched && !values[field.key]?.trim()} />)}

        <ConfirmList items={action.evidence} checks={checks} onChange={(key, value) => setChecks((current) => ({ ...current, [key]: value }))} flagMissing={touched} />

        {optionalFields.map((field) => <StepField key={field.key} field={field} value={values[field.key] ?? ''} onChange={(value) => setValue(field.key, value)} />)}

        <div>
          <label htmlFor="wf-step-reason" className="label">
            {action.reason ? <>{action.reasonLabel || 'Note'} <span className="text-critical" aria-hidden="true">*</span></> : 'Note (optional)'}
          </label>
          <textarea
            id="wf-step-reason"
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="field"
            maxLength={500}
            required={action.reason}
            aria-invalid={Boolean(reasonShort)}
            aria-describedby={action.reason ? 'wf-step-reason-help' : undefined}
          />
          {action.reason && <p id="wf-step-reason-help" className={cn('mt-1 text-meta', reasonShort ? 'font-medium text-critical' : 'text-ink-3')}>At least {REASON_MIN} characters.</p>}
        </div>

        {touched && missing.length > 0 && <InlineAlert tone="warning">Still needed: {missing.join(', ')}.</InlineAlert>}
        {error && <InlineAlert tone="critical" title="Not saved">{error}</InlineAlert>}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={submitting} onClick={() => void submit()}>{action.label}</Button>
      </DialogFooter>
    </>
  )
}

function StepField({ field, value, onChange, invalid = false }: { field: WorkflowStepField; value: string; onChange: (value: string) => void; invalid?: boolean }) {
  const id = `wf-step-${field.key}`
  const label = (
    <label htmlFor={id} className="label">
      {field.label}{field.required && <> <span className="text-critical" aria-hidden="true">*</span></>}
    </label>
  )
  if (field.type === 'select' && field.options) {
    return (
      <div>
        {label}
        <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className="field" required={field.required} aria-invalid={invalid}>
          <option value="">Choose one</option>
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
