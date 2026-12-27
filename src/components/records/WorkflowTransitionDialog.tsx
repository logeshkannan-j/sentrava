import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { transitionRecord } from '../../lib/api'
import type { RecordRow, WorkflowAction } from '../../lib/types'
import { cn, evidenceLabel, humanizeAction } from '../../lib/utils'
import { Button } from '../ui/primitives'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { InlineAlert } from '../ui/states'
import { useToast } from '../ui/toast'
import { ConfirmList, StatusChange } from './WorkflowStepDialog'

const REASON_MIN = 8

/** What a worker or gate pass step leads to, where the step's name does not already say it. */
const actionHelp: Record<string, string> = {
  submit_for_verification: 'Someone else must check the papers and verify this worker.',
  verify_worker: 'Check the identity papers against the originals. The person who sent the record for checking cannot verify it.',
  complete_induction: 'The worker becomes active and can enter the site.',
  suspend_worker: 'The worker cannot enter the site until reinstated.',
  reinstate_worker: 'The worker can enter the site again.',
  verify_access: 'The gate pass must belong to an active worker.',
  admit_worker: 'Marks the worker as inside the site.',
  record_exit: 'Marks the worker as outside the site.',
}

const accessActions = new Set(['verify_access', 'admit_worker'])

interface TransitionDialogProps {
  open: boolean
  onClose: () => void
  record: RecordRow | null
  action: WorkflowAction | null
  onDone?: (record: RecordRow) => void
}

/** Dialog for a step of the worker and gate pass workflows: the confirmations, the worker code and the note. */
export function WorkflowTransitionDialog({ open, onClose, record, action, onDone }: TransitionDialogProps) {
  const [submitting, setSubmitting] = useState(false)
  if (!record || !action) return null
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose() }}>
      <DialogContent variant="center" className="max-w-[540px]">
        {open && <TransitionBody key={`${record.id}-${action.action}-${record.version}`} onClose={onClose} record={record} action={action} onDone={onDone} submitting={submitting} setSubmitting={setSubmitting} />}
      </DialogContent>
    </Dialog>
  )
}

function TransitionBody({ onClose, record, action, onDone, submitting, setSubmitting }: {
  onClose: () => void
  record: RecordRow
  action: WorkflowAction
  onDone?: (record: RecordRow) => void
  submitting: boolean
  setSubmitting: (value: boolean) => void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [reason, setReason] = useState('')
  const [workerCode, setWorkerCode] = useState(() => (typeof record.meta?.workerCode === 'string' ? record.meta.workerCode : ''))
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState('')

  const label = humanizeAction(action.action)
  const needsWorker = accessActions.has(action.action)
  const evidence = (action.evidence ?? []).map((key) => ({ key, label: evidenceLabel(key) }))
  const reasonShort = action.reason && reason.trim().length < REASON_MIN
  const missing = [
    ...(evidence.some((item) => !checks[item.key]) ? [evidence.length === 1 ? 'the confirmation' : 'every confirmation'] : []),
    ...(needsWorker && workerCode.trim().length < 3 ? ['the worker code'] : []),
    ...(reasonShort ? ['a reason'] : []),
  ]

  const submit = async () => {
    setTouched(true)
    if (missing.length || submitting) return
    setSubmitting(true); setError('')
    try {
      const sent: Record<string, boolean | string> = {}
      evidence.forEach((item) => { sent[item.key] = true })
      if (needsWorker) sent.workerCode = workerCode.trim().toUpperCase()
      const response = await transitionRecord(record.id, {
        action: action.action,
        expectedVersion: record.version,
        reason: reason.trim() || undefined,
        evidence: sent,
      })
      toast.success(`${record.code} is now “${action.to}”`)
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
      onDone?.(response.record)
      onClose()
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{record.code}, {record.name}</DialogDescription>
          <StatusChange from={record.status} to={action.to} />
        </DialogHeader>
        <DialogBody className="space-y-4">
          {actionHelp[action.action] && <p className="text-ui leading-relaxed text-ink-2">{actionHelp[action.action]}</p>}

          <ConfirmList items={evidence} checks={checks} onChange={(key, value) => setChecks((current) => ({ ...current, [key]: value }))} flagMissing={touched} />

          {needsWorker && (
            <div>
              <label htmlFor="wf-worker" className="label">Worker code <span className="text-critical" aria-hidden="true">*</span></label>
              <input id="wf-worker" value={workerCode} onChange={(event) => setWorkerCode(event.target.value.toUpperCase())} className="field tabular" autoComplete="off" spellCheck={false} aria-invalid={touched && workerCode.trim().length < 3} aria-describedby="wf-worker-help" />
              <p id="wf-worker-help" className="mt-1 text-meta text-ink-3">The code on the worker’s ID card, such as WRK-2026-001.</p>
            </div>
          )}

          <div>
            <label htmlFor="wf-reason" className="label">{action.reason ? <>Reason <span className="text-critical" aria-hidden="true">*</span></> : 'Note (optional)'}</label>
            <textarea id="wf-reason" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} className="field" maxLength={500} aria-invalid={Boolean(touched && reasonShort)} aria-describedby={action.reason ? 'wf-reason-help' : undefined} />
            {action.reason && <p id="wf-reason-help" className={cn('mt-1 text-meta', touched && reasonShort ? 'font-medium text-critical' : 'text-ink-3')}>At least {REASON_MIN} characters.</p>}
          </div>

          {touched && missing.length > 0 && <InlineAlert tone="warning">Still needed: {missing.join(', ')}.</InlineAlert>}
          {error && <InlineAlert tone="critical" title="Not saved">{error}</InlineAlert>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>Cancel</Button>
          <Button variant={/suspend/.test(action.action) ? 'danger' : 'primary'} loading={submitting} onClick={() => void submit()}>{label}</Button>
        </DialogFooter>
    </>
  )
}
