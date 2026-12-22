import { useId, useState, type FormEvent } from 'react'
import { runPermitAction } from '../../lib/permit-api'
import type { PermitActionCapability, PermitPayload } from '../../lib/permit-types'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Checkbox } from '../ui/controls'
import { Button } from '../ui/primitives'
import { InlineAlert } from '../ui/states'

const COPY: Record<string, { title: string; text: string; reasonLabel: string; placeholder: string; button: string; danger?: boolean }> = {
  activate_permit: {
    title: 'Start work', text: 'Confirm both points with the work party at the work spot. The permit then shows as active.',
    reasonLabel: 'Note (optional)', placeholder: '', button: 'Start work',
  },
  suspend_permit: {
    title: 'Stop work (suspend)', text: 'Everyone stops work and leaves the area until the issuer resumes the permit.',
    reasonLabel: 'Why is work stopped?', placeholder: 'e.g. Gas alarm near the work spot', button: 'Stop work', danger: true,
  },
  resume_permit: {
    title: 'Resume work', text: 'Only resume when the reason for stopping is fixed and the site is safe again.',
    reasonLabel: 'What was checked?', placeholder: 'e.g. Area ventilated and gas test passed again', button: 'Resume work',
  },
  reject_permit: {
    title: 'Send back for changes', text: 'The permit goes back to draft. All signatures are cancelled and it must be signed again.',
    reasonLabel: 'What must be changed?', placeholder: 'e.g. Fire blanket missing on the cable tray', button: 'Send back', danger: true,
  },
  cancel_permit: {
    title: 'Cancel this permit', text: 'A cancelled permit cannot be used again. It stays in the records.',
    reasonLabel: 'Why is it cancelled?', placeholder: 'e.g. Work moved to next week', button: 'Cancel permit', danger: true,
  },
}

export function PermitActionDialog({ open, onClose, permit, action, onDone }: {
  open: boolean
  onClose: () => void
  permit: PermitPayload
  action: PermitActionCapability
  onDone: (permit: PermitPayload) => void
}) {
  const id = useId()
  const copy = COPY[action.action] ?? { title: action.label, text: '', reasonLabel: 'Reason', placeholder: '', button: action.label }
  const [reason, setReason] = useState('')
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const reasonValid = !action.reason || reason.trim().length >= 8
  const evidenceValid = action.evidence.every((item) => checks[item.key])
  const canSubmit = reasonValid && evidenceValid && !busy && !action.blocked

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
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
      <DialogContent aria-describedby={`${id}-text`}>
        <form onSubmit={submit}>
          <DialogHeader>
            <span className="eyebrow">{permit.record.code}</span>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription id={`${id}-text`}>{copy.text}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {action.evidence.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="label">Confirm</legend>
                {action.evidence.map((item) => (
                  <label key={item.key} className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-2/50 px-3 py-2.5 text-[12.5px] text-ink">
                    <Checkbox checked={Boolean(checks[item.key])} onCheckedChange={(value) => setChecks((current) => ({ ...current, [item.key]: value === true }))} className="mt-0.5" />
                    <span>{item.label}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {(action.reason || action.action === 'activate_permit') && (
              <div>
                <label className="label" htmlFor={`${id}-reason`}>{copy.reasonLabel}</label>
                <textarea id={`${id}-reason`} className="field min-h-[84px]" value={reason} maxLength={500} placeholder={copy.placeholder} onChange={(event) => setReason(event.target.value)} />
                {action.reason && <p className="mt-1 text-[11px] text-ink-3">At least 8 characters. Everyone on the permit sees this.</p>}
              </div>
            )}
            {action.blocked && <InlineAlert tone="warning" title="Not possible right now">{action.blocked}</InlineAlert>}
            {error && <InlineAlert tone="critical" title="Nothing was changed">{error}</InlineAlert>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={busy}>Close</Button>
            <Button type="submit" variant={copy.danger ? 'danger' : 'primary'} loading={busy} disabled={!canSubmit}>{copy.button}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
