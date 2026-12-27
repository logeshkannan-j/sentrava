import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useApp } from '../../lib/app-context'
import { signPermit } from '../../lib/permit-api'
import { formatSiteTime, isoToSiteInput, siteInputToIso } from '../../lib/permit-format'
import { typedSignatureImage } from '../../lib/permit-signature'
import type { PermitPayload, SignatureSlot } from '../../lib/permit-types'
import { cn } from '../../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button, SignMark } from '../ui/primitives'
import { InlineAlert } from '../ui/states'
import { SegmentedControl } from '../ui/tabs'
import { SIGN_LABELS } from './sign-labels'
import { SignaturePad, type SignaturePadHandle } from './SignaturePad'

/** What the signature sets off, where the statement being signed does not already say it. */
const AFTER: Partial<Record<SignatureSlot, string>> = {
  request: 'Signing locks the work details and asks the safety officer to check the site.',
  check: 'Signing sends the permit to the issuer for approval.',
}

const REASON_MIN = 8

export function SignDialog({ open, onClose, permit, slot, onSigned }: {
  open: boolean
  onClose: () => void
  permit: PermitPayload
  slot: SignatureSlot
  onSigned: (permit: PermitPayload) => void
}) {
  const { context } = useApp()
  const padRef = useRef<SignaturePadHandle | null>(null)
  const id = useId()
  const [method, setMethod] = useState<'drawn' | 'typed'>('drawn')
  const [hasInk, setHasInk] = useState(false)
  // A typed signature starts with the signed-in person's name; the local account has no real name to offer.
  const [typedName, setTypedName] = useState(context?.authMode === 'session' ? context?.name ?? '' : '')
  const [note, setNote] = useState('')
  const [attempted, setAttempted] = useState(false)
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

  const allowed = Boolean(capability?.allowed)
  const noteRequired = slot === 'extension'
  const hasNote = slot === 'extension' || slot === 'handback' || slot === 'closure'
  const noteValid = !noteRequired || note.trim().length >= REASON_MIN
  const markValid = method === 'drawn' ? hasInk : typedName.trim().length >= 2
  const extensionValid = slot !== 'extension' || Boolean(siteInputToIso(newEnd, timeZone))
  const missing = capability?.missing ?? []
  /** What this dialog still needs before it can sign. Listed only after the button was pressed. */
  const toFinish = [
    ...(extensionValid ? [] : ['The new end time']),
    ...(noteValid ? [] : [`A reason of at least ${REASON_MIN} characters`]),
    ...(markValid ? [] : [method === 'drawn' ? 'Your signature, drawn in the box' : 'Your full name']),
  ]

  const checklist = useMemo(() => {
    const items = permit.document.checklist
    const mandatory = items.filter((item) => item.mandatory)
    return {
      answered: items.filter((item) => item.answer).length, total: items.length,
      mandatoryYes: mandatory.filter((item) => item.answer === 'yes').length, mandatory: mandatory.length,
    }
  }, [permit.document.checklist])
  const checklistDone = checklist.answered === checklist.total && checklist.mandatoryYes === checklist.mandatory

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!allowed || busy) return
    if (toFinish.length > 0) { setAttempted(true); return }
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
      <DialogContent variant="wide" {...(AFTER[slot] ? {} : { 'aria-describedby': undefined })}>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{SIGN_LABELS[slot]}</DialogTitle>
            {AFTER[slot] ? <DialogDescription>{AFTER[slot]}</DialogDescription> : null}
          </DialogHeader>
          <DialogBody className="space-y-5">
            {slot === 'approve' && (
              <p className="flex items-center gap-2 text-ui text-ink-2">
                <SignMark tone={checklistDone ? 'success' : 'critical'} size={11} />
                <span className="tabular">Checklist: {checklist.answered} of {checklist.total} answered, {checklist.mandatoryYes} of {checklist.mandatory} Must items Yes</span>
              </p>
            )}

            {slot === 'extension' && (
              <div>
                <label className="label" htmlFor={`${id}-end`}>New end time</label>
                <input id={`${id}-end`} type="datetime-local" className="field sm:max-w-xs" value={newEnd} onChange={(event) => setNewEnd(event.target.value)} aria-invalid={attempted && !extensionValid ? true : undefined} />
                <p className="mt-1 text-label text-ink-2">
                  Now ends {formatSiteTime(currentEnd, timeZone)}. Up to {limits.maxExtensionHours} hours more. This is extension {extensionCount + 1} of {limits.maxExtensions}.
                </p>
              </div>
            )}

            {hasNote && (
              <div>
                <label className="label" htmlFor={`${id}-note`}>{noteRequired ? 'Reason for the extension' : 'Note (optional)'}</label>
                <textarea
                  id={`${id}-note`} className="field min-h-[70px]" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)}
                  aria-invalid={noteRequired && !noteValid && (attempted || note.length > 0) ? true : undefined}
                />
                {noteRequired && <p className="mt-1 text-label text-ink-2">At least {REASON_MIN} characters.</p>}
              </div>
            )}

            <div>
              <div className="label">By signing you confirm</div>
              <p id={`${id}-statement`} className="border-l-2 border-line-strong pl-3 text-ui leading-relaxed text-ink">{box.statement}</p>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="label mb-0">Your signature</span>
                <SegmentedControl
                  value={method}
                  onChange={(value) => setMethod(value)}
                  options={[{ value: 'drawn', label: 'Draw' }, { value: 'typed', label: 'Type my name' }]}
                />
              </div>
              {method === 'drawn' ? (
                <SignaturePad ref={padRef} onInkChange={setHasInk} describedBy={`${id}-statement`} />
              ) : (
                <div className="space-y-2">
                  <label className="sr-only" htmlFor={`${id}-typed`}>Your full name</label>
                  <input id={`${id}-typed`} className="field" value={typedName} maxLength={80} onChange={(event) => setTypedName(event.target.value)} placeholder="Your full name" autoComplete="name" />
                  {/* The paper stays white in both themes, like the printed permit. */}
                  <div data-theme="light" className="grid h-24 place-items-center rounded-lg border border-line-strong bg-surface px-3" aria-hidden="true">
                    <span className={cn('max-w-full truncate text-d3', typedName.trim() ? 'text-ink' : 'text-ink-3')} style={{ fontFamily: '"Segoe Script", "Brush Script MT", "Lucida Handwriting", cursive', fontStyle: 'italic' }}>{typedName.trim() || 'Your name'}</span>
                  </div>
                </div>
              )}
              <p className="text-label text-ink-2">Signing as {context?.name ?? 'you'}{context?.roleLabel ? `, ${context.roleLabel}` : ''}</p>
            </div>

            {!allowed && capability?.blocked ? <InlineAlert tone="warning">{capability.blocked}</InlineAlert> : null}
            {!allowed && !capability?.blocked && missing.length > 0 && (
              <InlineAlert tone="warning" title="Still needed">
                <ul className="list-disc space-y-0.5 pl-4">{missing.map((item) => <li key={item}>{item}</li>)}</ul>
              </InlineAlert>
            )}
            {allowed && attempted && toFinish.length > 0 && (
              <InlineAlert tone="warning" title="Still needed">
                <ul className="list-disc space-y-0.5 pl-4">{toFinish.map((item) => <li key={item}>{item}</li>)}</ul>
              </InlineAlert>
            )}
            {error && (
              <InlineAlert tone="critical" title="Not signed">
                {error}
                {details.length > 0 ? <ul className="mt-1 list-disc space-y-0.5 pl-4">{details.map((item) => <li key={item}>{item}</li>)}</ul> : null}
              </InlineAlert>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!allowed}>{SIGN_LABELS[slot]}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
