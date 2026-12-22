import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { transitionRecord } from '../../lib/api'
import type { RecordRow, WorkflowAction } from '../../lib/types'
import { cn, evidenceLabel, humanizeAction } from '../../lib/utils'
import { Badge, Button } from '../ui/primitives'
import { Checkbox } from '../ui/controls'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { InlineAlert } from '../ui/states'
import { useToast } from '../ui/toast'

const actionHelp: Record<string, string> = {
  submit_for_verification: 'Send this worker record to the workforce review queue. A different authorised reviewer must verify it.',
  verify_worker: 'Confirm identity documents have been checked against the original. A different authorised reviewer from the submitter is required.',
  schedule_induction: 'Move the verified worker into the induction scheduling queue.',
  complete_induction: 'Record induction attendance and release the worker as active on site.',
  suspend_worker: 'Suspend site access immediately. Provide the reason for the audit trail.',
  reinstate_worker: 'Reinstate the worker after eligibility has been re-checked.',
  submit_for_approval: 'Submit the permit for authorised approval with risk assessment and controls verified.',
  approve_permit: 'Approve the permit as a second authorised approver. The submitter cannot approve their own permit.',
  activate_permit: 'Activate the approved permit after site controls and isolations are confirmed.',
  close_permit: 'Close the permit after work area close-out has been verified.',
  assign_corrective_action: 'Assign a corrective action owner and due date for this observation.',
  verify_corrective_action: 'Verify the corrective action is effective and close the observation.',
  start_incident_review: 'Confirm immediate controls are in place and start the formal incident review.',
  close_incident: 'Close the incident once investigation and corrective actions are complete.',
  verify_access: 'Verify the gate pass against an active worker record.',
  admit_worker: 'Admit the worker through the gate and mark them inside site.',
  record_exit: 'Record the worker exit and close out gate access.',
}

const accessActions = new Set(['verify_access', 'admit_worker'])

export function WorkflowTransitionDialog({ open, onClose, record, action, onDone }: {
  open: boolean
  onClose: () => void
  record: RecordRow | null
  action: WorkflowAction | null
  onDone?: (record: RecordRow) => void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [reason, setReason] = useState('')
  const [workerCode, setWorkerCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setChecks({})
    setReason('')
    setError('')
    setWorkerCode(typeof record?.meta?.workerCode === 'string' ? record.meta.workerCode : '')
  }, [open, record?.id, action?.action, record?.meta])

  if (!record || !action) return null
  const label = humanizeAction(action.action)
  const needsWorker = accessActions.has(action.action)
  const requiresReason = action.reason
  const evidenceKeys = action.evidence ?? []
  const allChecked = evidenceKeys.every((key) => checks[key])
  const reasonValid = !requiresReason || reason.trim().length >= 8
  const workerValid = !needsWorker || workerCode.trim().length > 2
  const canSubmit = allChecked && reasonValid && workerValid && !submitting

  const submit = async () => {
    if (!canSubmit) return
    setSubmitting(true); setError('')
    try {
      const evidence: Record<string, boolean | string> = {}
      evidenceKeys.forEach((key) => { evidence[key] = true })
      if (needsWorker) evidence.workerCode = workerCode.trim().toUpperCase()
      const response = await transitionRecord(record.id, {
        action: action.action,
        expectedVersion: record.version,
        reason: reason.trim() || undefined,
        evidence,
      })
      toast.success(`${record.code} moved to ${action.to}`, `${label} recorded in the audit trail.`)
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
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose() }}>
      <DialogContent variant="center" className="max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{record.code}, {record.name}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-surface-2 px-3.5 py-3">
            <span className="text-meta font-semibold text-ink-3">Status</span>
            <span className="text-label font-semibold text-ink">{record.status}</span>
            <ArrowRight size={14} className="text-ink-3" />
            <Badge tone="gold">{action.to}</Badge>
          </div>

          <p className="text-ui leading-relaxed text-ink-2">{actionHelp[action.action] ?? 'This action advances the record through its controlled workflow and is recorded in the audit trail.'}</p>

          {evidenceKeys.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-meta font-semibold text-ink-3">Required confirmations</legend>
              {evidenceKeys.map((key) => (
                <label key={key} className={cn('flex min-h-10 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors', checks[key] ? 'border-success bg-success-soft' : 'border-line-strong hover:bg-surface-2')}>
                  <Checkbox checked={Boolean(checks[key])} onCheckedChange={(value) => setChecks((current) => ({ ...current, [key]: Boolean(value) }))} className="mt-0.5" aria-label={evidenceLabel(key)} />
                  <span className="text-ui font-semibold leading-snug text-ink">{evidenceLabel(key)}</span>
                </label>
              ))}
            </fieldset>
          )}

          {needsWorker && (
            <div>
              <label htmlFor="wf-worker" className="label">Active worker reference <span className="text-critical">*</span></label>
              <input id="wf-worker" value={workerCode} onChange={(event) => setWorkerCode(event.target.value.toUpperCase())} className="field font-mono" placeholder="e.g. WRK-08421" autoComplete="off" />
              <p className="mt-1 text-meta text-ink-3">Must match an active worker in this project. The reference is on the worker's ID card.</p>
            </div>
          )}

          <div>
            <label htmlFor="wf-reason" className="label">{requiresReason ? <>Reason <span className="text-critical">*</span></> : 'Note (optional)'}</label>
            <textarea
              id="wf-reason"
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="field"
              placeholder={requiresReason ? 'Explain the basis for this decision (at least 8 characters). It is kept in the history.' : 'Anything the next person should know.'}
              aria-invalid={Boolean(requiresReason && reason.length > 0 && reason.trim().length < 8)}
            />
            {requiresReason && <p className={cn('mt-1 text-meta', reason.trim().length >= 8 ? 'text-ink-3' : 'text-ink-2')}>{reason.trim().length} of 8 characters needed</p>}
          </div>

          {error && <InlineAlert tone="critical" title="Action not completed">{error}</InlineAlert>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>Cancel</Button>
          <Button variant="primary" loading={submitting} disabled={!canSubmit} onClick={() => void submit()} icon={<CheckCircle2 size={14} />}>
            {submitting ? 'Recording' : `Confirm ${label.toLowerCase()}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
