import { useId, useState, type FormEvent } from 'react'
import { runPermitAction } from '../../lib/permit-api'
import type { PermitActionCapability, PermitPayload } from '../../lib/permit-types'
import { ConfirmList } from '../records/WorkflowStepDialog'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/primitives'
import { InlineAlert } from '../ui/states'

const REASON_MIN = 8

/** What each step leads to, and what its note is for. The step's own name is the dialog's title and its button. */
const COPY: Record<string, { text: string; reasonLabel: string; danger?: boolean }> = {
  activate_permit: { text: 'Go through these with the work party at the work spot.', reasonLabel: 'Note (optional)' },
  suspend_permit: { text: 'Everyone stops work and leaves the area until the issuer resumes the permit.', reasonLabel: 'Why is work stopped?', danger: true },
  resume_permit: { text: 'Resume only when the reason for stopping is fixed.', reasonLabel: 'What was checked?' },
  reject_permit: { text: 'The permit goes back to draft and every signature on it is cancelled.', reasonLabel: 'What must be changed?', danger: true },
  cancel_permit: { text: 'A cancelled permit cannot be used again.', reasonLabel: 'Why is it cancelled?', danger: true },
}

export function PermitActionDialog({ open, onClose, permit, action, onDone }: {
  open: boolean
  onClose: () => void
  permit: PermitPayload
  action: PermitActionCapability
  onDone: (permit: PermitPayload) => void
}) {
  const id = useId()
  const copy = COPY[action.action] ?? { text: '', reasonLabel: 'Reason' }
  const [reason, setReason] = useState('')
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const reasonShort = action.reason && reason.trim().length < REASON_MIN
  const missing = [
    ...(action.evidence.some((item) => !checks[item.key]) ? [action.evidence.length === 1 ? 'the confirmation' : 'every confirmation'] : []),
    ...(reasonShort ? ['a reason'] : []),
  ]

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (missing.length || busy || action.blocked) return
    setBusy(true)
    setError('')
    try {
      const result = await runPermitAction(permit.record.id, {
        action: action.action, expectedVersion: permit.record.version,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(action.evidence.length ? { evidence: Object.fromEntries(action.evidence.map((item) => [item.key, true])) } : {}),
      })
      onDone(result.permit)
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent aria-describedby={copy.text ? `${id}-text` : undefined}>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{action.label}</DialogTitle>
            {copy.text && <DialogDescription id={`${id}-text`}>{copy.text}</DialogDescription>}
          </DialogHeader>
          <DialogBody className="space-y-4">
            <ConfirmList items={action.evidence} checks={checks} onChange={(key, value) => setChecks((current) => ({ ...current, [key]: value }))} flagMissing={touched} />
            {(action.reason || action.action === 'activate_permit') && (
              <div>
                <label className="label" htmlFor={`${id}-reason`}>{copy.reasonLabel}</label>
                <textarea id={`${id}-reason`} className="field min-h-[84px]" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} aria-invalid={Boolean(touched && reasonShort)} aria-describedby={action.reason ? `${id}-help` : undefined} />
                {action.reason && <p id={`${id}-help`} className={touched && reasonShort ? 'mt-1 text-meta font-medium text-critical' : 'mt-1 text-meta text-ink-3'}>At least {REASON_MIN} characters.</p>}
              </div>
            )}
            {action.blocked && <InlineAlert tone="warning">{action.blocked}</InlineAlert>}
            {!action.blocked && touched && missing.length > 0 && <InlineAlert tone="warning">Still needed: {missing.join(', ')}.</InlineAlert>}
            {error && <InlineAlert tone="critical" title="Not saved">{error}</InlineAlert>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={busy}>{action.action === 'cancel_permit' ? 'Keep permit' : 'Cancel'}</Button>
            <Button type="submit" variant={copy.danger ? 'danger' : 'primary'} loading={busy} disabled={Boolean(action.blocked)}>{action.label}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
