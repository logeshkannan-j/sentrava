import { CheckCircle2, Fingerprint, Keyboard, PenLine, ShieldCheck } from 'lucide-react'
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useApp } from '../../lib/app-context'
import { signPermit } from '../../lib/permit-api'
import { formatSiteTime, isoToSiteInput, SIGN_BUTTON_LABELS, siteInputToIso } from '../../lib/permit-format'
import type { PermitPayload, SignatureSlot } from '../../lib/permit-types'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button, SignMark } from '../ui/primitives'
import { InlineAlert } from '../ui/states'
import { SegmentedControl } from '../ui/tabs'
import { typedSignatureImage } from '../../lib/permit-signature'
import { SignaturePad, type SignaturePadHandle } from './SignaturePad'

const TITLES: Record<SignatureSlot, string> = {
  request: 'Sign the permit request',
  check: 'Sign the safety check',
  approve: 'Approve and issue the permit',
  extension: 'Extend the permit',
  handback: 'Hand back the permit',
  closure: 'Close the permit',
}

const INTRO: Record<SignatureSlot, string> = {
  request: 'You are the permit receiver. After you sign, the details are locked and the safety officer is asked to check the site.',
  check: 'Check the site and every checklist answer before you sign. After you sign, the permit goes to the issuer for approval.',
  approve: 'Approving allows the work to start at the place and time on the permit.',
  extension: 'Recheck the work spot first. The permit will end at the new time you choose.',
  handback: 'Hand back when the work is finished or stopped for the day.',
  closure: 'Inspect the work area. Close the permit only when it is safe.',
}

export function SignDialog({ open, onClose, permit, slot, onSigned }: {
  open: boolean
  onClose: () => void
  permit: PermitPayload
  slot: SignatureSlot
  onSigned: (permit: PermitPayload) => void
}) {
  const { context } = useApp()
  const padRef = useRef<SignaturePadHandle | null>(null)
  const statementId = useId()
  const [method, setMethod] = useState<'drawn' | 'typed'>('drawn')
  const [hasInk, setHasInk] = useState(false)
  // A typed signature starts with the signed-in person's name; the local account has no real name to offer.
  const [typedName, setTypedName] = useState(context?.authMode === 'session' ? context?.name ?? '' : '')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [details, setDetails] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const timeZone = permit.org.timeZone
  const box = permit.catalog.slots[slot]
  const capability = permit.can.sign.find((entry) => entry.slot === slot)
  const limits = permit.catalog.limits
  const currentEnd = permit.document.data.validToAt
  const [newEnd, setNewEnd] = useState(() => {
    const end = Date.parse(currentEnd)
    return Number.isFinite(end) ? isoToSiteInput(new Date(end + 2 * 3600000).toISOString(), timeZone) : ''
  })
  const extensionCount = permit.signatures.filter((signature) => signature.slot === 'extension').length

  const noteRequired = slot === 'extension'
  const noteValid = !noteRequired || note.trim().length >= 8
  const markValid = method === 'drawn' ? hasInk : typedName.trim().length >= 2
  const missing = capability?.missing ?? []
  const extensionValid = slot !== 'extension' || Boolean(siteInputToIso(newEnd, timeZone))
  const canSubmit = Boolean(capability?.allowed) && markValid && noteValid && extensionValid && !busy

  const checklistSummary = useMemo(() => {
    const items = permit.document.checklist
    const mandatory = items.filter((item) => item.mandatory)
    return {
      answered: items.filter((item) => item.answer).length, total: items.length,
      mandatoryYes: mandatory.filter((item) => item.answer === 'yes').length, mandatory: mandatory.length,
    }
  }, [permit.document.checklist])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError('')
    setDetails([])
    try {
      const image = method === 'drawn' ? padRef.current?.toDataUrl() ?? '' : typedSignatureImage(typedName.trim())
      if (method === 'drawn' && !image) { setError('Draw your signature in the box first.'); setBusy(false); return }
      const result = await signPermit(permit.record.id, {
        slot, expectedVersion: permit.record.version, method,
        ...(image ? { image } : {}),
        ...(method === 'typed' ? { typedName: typedName.trim() } : {}),
        ...(note.trim() ? { reason: note.trim() } : {}),
        ...(slot === 'extension' ? { newValidToAt: siteInputToIso(newEnd, timeZone) } : {}),
      })
      onSigned(result.permit)
    } catch (caught) {
      const failure = caught as Error & { details?: string[] }
      setError(failure.details?.length ? failure.message.replace(failure.details.join(' '), '').trim() : failure.message)
      setDetails(failure.details ?? [])
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent variant="wide" aria-describedby={`${statementId}-intro`}>
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{TITLES[slot]}</DialogTitle>
            <DialogDescription id={`${statementId}-intro`}>{INTRO[slot]}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-md bg-surface-2 px-3.5 py-2.5 text-ui">
              <ShieldCheck size={16} className="text-ink-3" aria-hidden="true" />
              <span className="text-ink-2">Signing as <strong className="text-ink">{context?.name ?? 'you'}</strong>{context?.roleLabel ? <>, {context.roleLabel}</> : null}</span>
              <span className="ml-auto inline-flex items-center gap-1 font-mono text-meta text-ink-3" title="A code made from everything written on the permit. It is saved with your signature.">
                <Fingerprint size={14} aria-hidden="true" /> {permit.fingerprint}
              </span>
            </div>

            {slot === 'approve' && (
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-md bg-surface-2 px-3 py-2 text-ui"><span className="text-ink-3">Checklist answered</span><div className="font-semibold text-ink">{checklistSummary.answered} of {checklistSummary.total}</div></div>
                <div className="rounded-md bg-surface-2 px-3 py-2 text-ui"><span className="text-ink-3">Mandatory items ticked Yes</span><div className="flex items-center gap-1.5 font-semibold text-ink"><SignMark tone={checklistSummary.mandatoryYes === checklistSummary.mandatory ? 'success' : 'critical'} size={11} />{checklistSummary.mandatoryYes} of {checklistSummary.mandatory}</div></div>
              </div>
            )}

            {slot === 'extension' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor={`${statementId}-end`}>New end time</label>
                  <input id={`${statementId}-end`} type="datetime-local" className="field" value={newEnd} onChange={(event) => setNewEnd(event.target.value)} required />
                  <p className="mt-1 text-label text-ink-3">Now ends {formatSiteTime(currentEnd, timeZone)}. Up to {limits.maxExtensionHours} hours more.</p>
                </div>
                <div className="rounded-md bg-surface-2 px-3 py-2 text-ui text-ink-2">
                  Extension {extensionCount + 1} of {limits.maxExtensions}. After {limits.maxExtensions} extensions, close this permit and raise a new one.
                </div>
              </div>
            )}

            {(slot === 'extension' || slot === 'handback' || slot === 'closure') && (
              <div>
                <label className="label" htmlFor={`${statementId}-note`}>{slot === 'extension' ? 'Reason for the extension' : 'Note (optional)'}</label>
                <textarea
                  id={`${statementId}-note`} className="field min-h-[70px]" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)}
                  placeholder={slot === 'extension' ? 'e.g. Concrete pour delayed by rain' : slot === 'handback' ? 'e.g. Work finished. Scrap and tools removed.' : 'e.g. Area inspected, isolations removed.'}
                  aria-invalid={noteRequired && note.length > 0 && !noteValid}
                />
                {noteRequired && <p className="mt-1 text-label text-ink-3">At least 8 characters.</p>}
              </div>
            )}

            <div className="rounded-md bg-info-soft px-3.5 py-3">
              <div className="mb-1 text-label font-semibold text-ink-2">By signing you confirm</div>
              <p id={statementId} className="text-ui leading-relaxed text-ink">{box.statement}</p>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="label mb-0">Your signature</span>
                <SegmentedControl
                  value={method}
                  onChange={(value) => setMethod(value)}
                  options={[{ value: 'drawn', label: 'Draw', icon: <PenLine size={14} /> }, { value: 'typed', label: 'Type my name', icon: <Keyboard size={14} /> }]}
                />
              </div>
              {method === 'drawn' ? (
                <SignaturePad ref={padRef} onInkChange={setHasInk} describedBy={statementId} />
              ) : (
                <div className="space-y-2">
                  <label className="sr-only" htmlFor={`${statementId}-typed`}>Type your full name</label>
                  <input id={`${statementId}-typed`} className="field" value={typedName} maxLength={80} onChange={(event) => setTypedName(event.target.value)} placeholder="Your full name" autoComplete="name" />
                  <div className="grid h-[96px] place-items-center rounded-lg border border-line-strong bg-white px-3" aria-hidden="true">
                    <span className="truncate text-d3 text-[#13213A]" style={{ fontFamily: '"Segoe Script", "Brush Script MT", "Lucida Handwriting", cursive', fontStyle: 'italic' }}>{typedName.trim() || 'Your name'}</span>
                  </div>
                </div>
              )}
            </div>

            {capability && !capability.allowed && (capability.blocked || missing.length > 0) && (
              <InlineAlert tone="warning" title={capability.blocked ? 'You cannot sign this box yet' : 'Finish these first'}>
                {capability.blocked ? capability.blocked : (
                  <ul className="list-disc space-y-0.5 pl-4">{missing.map((item) => <li key={item}>{item}</li>)}</ul>
                )}
              </InlineAlert>
            )}
            {error && (
              <InlineAlert tone="critical" title={error}>
                {details.length > 0 ? <ul className="list-disc space-y-0.5 pl-4">{details.map((item) => <li key={item}>{item}</li>)}</ul> : 'Nothing was signed.'}
              </InlineAlert>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant={slot === 'closure' || slot === 'approve' ? 'success' : 'primary'} loading={busy} disabled={!canSubmit} icon={<CheckCircle2 size={15} />}>
              {SIGN_BUTTON_LABELS[slot]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
