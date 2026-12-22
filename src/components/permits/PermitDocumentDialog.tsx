import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight, CircleHelp, ClipboardList, FileText, History, ListChecks, PenLine, Printer, Save, ShieldAlert, Undo2, UserRound, X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../../lib/app-context'
import { getPermit, savePermitDocument } from '../../lib/permit-api'
import { formatSiteTime, permitStatusTone, SIGN_BUTTON_LABELS } from '../../lib/permit-format'
import type { PermitActionCapability, PermitPayload, SignatureSlot } from '../../lib/permit-types'
import { cn } from '../../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Badge, Button, IconButton, SignMark } from '../ui/primitives'
import { ErrorState, InlineAlert, Skeleton } from '../ui/states'
import { Tabs } from '../ui/tabs'
import { useToast } from '../ui/toast'
import { PermitActionDialog } from './PermitActionDialog'
import { PermitDocumentView } from './PermitDocumentView'
import { buildSavePayload, draftFromPermit, type PermitDraft } from '../../lib/permit-draft'
import { PermitChecklistEditor, PermitDetailsForm } from './PermitEditor'
import { PermitStepper } from './PermitStepper'
import { SignDialog } from './SignDialog'

type TabId = 'document' | 'details' | 'checklist' | 'history'
const GUIDE_KEY = 'sentrava.permitGuide.v1'

const SIGNED_TOAST: Record<SignatureSlot, [string, string]> = {
  request: ['Request signed', 'The safety officer has been asked to check the site.'],
  check: ['Safety check signed', 'The permit issuer has been asked to approve it.'],
  approve: ['Permit approved', 'Work can start after the toolbox talk.'],
  extension: ['Permit extended', 'The new end time is on the permit.'],
  handback: ['Permit handed back', 'The safety officer has been asked to inspect and close it.'],
  closure: ['Permit closed', 'The permit is kept as a record.'],
}
const ACTION_TOAST: Record<string, string> = {
  activate_permit: 'Work started', suspend_permit: 'Work stopped', resume_permit: 'Work resumed', reject_permit: 'Sent back for changes', cancel_permit: 'Permit cancelled',
}

function defaultTab(permit: PermitPayload): TabId {
  if (permit.can.edit === 'full') return 'details'
  if (permit.can.edit === 'checklist') return 'checklist'
  return 'document'
}

function PermitGuide({ onClose }: { onClose: () => void }) {
  const steps = [
    ['Request', 'The permit receiver fills in the work, place, time, hazards and PPE, then signs the request.'],
    ['Safety check', 'The safety officer visits the spot, answers every checklist item and signs. Gas tests for hot work and confined spaces.'],
    ['Approval', 'The permit issuer or area in-charge signs to approve. This is blocked until every Must item is “Yes”.'],
    ['Start work', 'The receiver gives the toolbox talk and displays the permit at the work spot.'],
    ['Hand-back', 'When the work is done, the receiver hands the area back and signs.'],
    ['Closure', 'The safety officer inspects the area and closes the permit.'],
  ]
  return (
    <section aria-labelledby="ptw-guide-title" className="surface relative p-4 sm:p-5">
      <IconButton label="Hide the guide" className="absolute right-2.5 top-2.5" onClick={onClose}><X size={15} /></IconButton>
      <h3 id="ptw-guide-title" className="flex items-center gap-2 pr-10 font-display text-lead font-semibold text-ink"><CircleHelp size={18} className="text-ink-3" aria-hidden="true" />How a work permit works</h3>
      <ol className="mt-3 grid gap-4 sm:grid-cols-3 lg:grid-cols-6 lg:gap-0 lg:divide-x lg:divide-line-soft">
        {steps.map(([title, text], index) => (
          <li key={title} className="lg:px-3 lg:first:pl-0 lg:last:pr-0">
            <span className="block font-display text-title font-bold leading-none text-ink-3" aria-hidden="true">{index + 1}</span>
            <div className="mt-1 text-ui font-semibold text-ink">{title}</div>
            <p className="mt-0.5 text-label leading-relaxed text-ink-2">{text}</p>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-label text-ink-2">Each signature saves the signer’s name, role, time and a content code of the permit. One person cannot sign two steps that check each other.</p>
    </section>
  )
}

function HistoryList({ permit }: { permit: PermitPayload }) {
  const timeZone = permit.org.timeZone
  return (
    <div className="space-y-4">
      <section className="surface p-4 sm:p-5">
        <h3 className="mb-3 font-display text-lead font-semibold text-ink">Permit history</h3>
        {permit.history.length === 0 ? <p className="text-ui text-ink-3">Nothing has happened yet.</p> : (
          <ol className="space-y-4">
            {permit.history.map((event) => (
              <li key={event.id} className="flex gap-3">
                <SignMark tone={event.evidence?.e_signature ? 'success' : 'info'} size={12} className="mt-2" />
                <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-body font-semibold text-ink">{event.label}</span>
                  {event.fromStatus !== event.toStatus && <span className="text-label text-ink-3">{event.fromStatus} to {event.toStatus}</span>}
                  {Boolean(event.evidence?.e_signature) && <Badge tone="success" icon={<PenLine size={12} />}>Signed</Badge>}
                </div>
                <div className="mt-0.5 text-label text-ink-2">{event.actorName}{event.actorRoleLabel ? `, ${event.actorRoleLabel}` : ''}, {formatSiteTime(event.createdAt, timeZone)}</div>
                {event.reason && <p className="mt-1 rounded-md bg-surface-2 px-2.5 py-1.5 text-ui text-ink">“{event.reason}”</p>}
                {typeof event.evidence?.document_fingerprint === 'string' && <div className="mt-1 font-mono text-meta text-ink-3">Content code {event.evidence.document_fingerprint}</div>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      {permit.voided.length > 0 && (
        <section className="surface p-4 sm:p-5">
          <h3 className="mb-1 font-display text-lead font-semibold text-ink">Cancelled signatures</h3>
          <p className="mb-3 text-ui text-ink-3">Signatures are cancelled when a permit is sent back for changes. They are kept here as a record.</p>
          <ul className="divide-y divide-line-soft">
            {permit.voided.map((signature) => (
              <li key={signature.id} className="flex flex-wrap items-center gap-3 py-2.5">
                {signature.image ? <img src={signature.image} alt={`Cancelled signature of ${signature.signerName}`} className="h-8 w-24 rounded bg-white object-contain opacity-60" /> : null}
                <div className="min-w-0 text-ui">
                  <div className="font-semibold text-ink line-through decoration-critical/60">{signature.label}, {signature.signerName}</div>
                  <div className="text-ink-3">Signed {formatSiteTime(signature.signedAt, timeZone)}. Cancelled {formatSiteTime(signature.voidedAt, timeZone)}{signature.voidReason ? `. ${signature.voidReason}` : ''}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function PermitPrint({ permit, onDone }: { permit: PermitPayload; onDone: () => void }) {
  const [printedAt] = useState(() => new Date().toISOString())
  useEffect(() => {
    const finish = () => onDone()
    window.addEventListener('afterprint', finish)
    const timer = window.setTimeout(() => window.print(), 180)
    return () => { window.clearTimeout(timer); window.removeEventListener('afterprint', finish) }
  }, [onDone])
  return createPortal(
    <div id="print-root" className="ptw-print-root"><PermitDocumentView permit={permit} printedAt={printedAt} /></div>,
    document.body,
  )
}

export function PermitDocumentDialog({ recordId, open, onClose }: { recordId: string; open: boolean; onClose: () => void }) {
  const { projectId, navigate } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const queryKey = useMemo(() => ['permit', recordId, projectId], [recordId, projectId])
  const permitQuery = useQuery({ queryKey, queryFn: ({ signal }) => getPermit(recordId, signal), enabled: open && Boolean(recordId) })
  const permit = permitQuery.data
  const [tab, setTab] = useState<TabId | null>(null)
  const [draft, setDraft] = useState<PermitDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<{ message: string; details: string[] } | null>(null)
  const [signSlot, setSignSlot] = useState<SignatureSlot | null>(null)
  const [action, setAction] = useState<PermitActionCapability | null>(null)
  const [printing, setPrinting] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [guideOpen, setGuideOpen] = useState(() => {
    try { return localStorage.getItem(GUIDE_KEY) !== 'seen' } catch { return true }
  })
  const stopPrinting = useCallback(() => setPrinting(false), [])
  const baseDraft = useMemo(() => (permit ? draftFromPermit(permit) : null), [permit])
  const current = draft ?? baseDraft
  const dirty = draft !== null
  const activeTab: TabId = tab ?? (permit ? defaultTab(permit) : 'document')

  const hideGuide = () => {
    setGuideOpen(false)
    try { localStorage.setItem(GUIDE_KEY, 'seen') } catch { /* private mode */ }
  }

  const apply = (next: PermitPayload) => {
    queryClient.setQueryData(queryKey, next)
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ['records'] }),
      queryClient.invalidateQueries({ queryKey: ['record', recordId] }),
      queryClient.invalidateQueries({ queryKey: ['record-history', recordId] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      queryClient.invalidateQueries({ queryKey: ['audit'] }),
    ])
  }

  const save = async (): Promise<boolean> => {
    if (!permit || !draft) return true
    const payload = buildSavePayload(permit, draft, permit.can.edit)
    if (!payload) return true
    setSaving(true)
    setSaveError(null)
    try {
      const result = await savePermitDocument(permit.record.id, payload)
      apply(result.permit)
      setDraft(null)
      toast.success('Permit saved', `Revision ${result.permit.document.revision}`)
      return true
    } catch (caught) {
      const failure = caught as Error & { details?: string[]; status?: number }
      const details = failure.details ?? []
      setSaveError({ message: details.length ? failure.message.replace(details.join(' '), '').trim() : failure.message, details })
      if (failure.status === 409) void permitQuery.refetch()
      return false
    } finally {
      setSaving(false)
    }
  }

  const openSign = async (slot: SignatureSlot) => {
    if (dirty && !(await save())) return
    setSignSlot(slot)
  }

  const requestClose = () => {
    if (dirty) setConfirmClose(true)
    else onClose()
  }

  const goTo = (next: TabId) => {
    setTab(next)
    requestAnimationFrame(() => document.getElementById('ptw-tabs')?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }

  const tone = permit ? permitStatusTone(permit.progress.status) : 'neutral'
  const next = permit?.progress.next
  const nextSign = next?.slot ? permit?.can.sign.find((entry) => entry.slot === next.slot) : undefined
  const nextAction = next?.action ? permit?.can.actions.find((entry) => entry.action === next.action) : undefined
  const otherSigns = permit ? permit.can.sign.filter((entry) => entry.allowed && entry.slot !== next?.slot) : []
  const otherActions = permit ? permit.can.actions.filter((entry) => entry.action !== next?.action) : []
  const answered = current ? current.checklist.filter((item) => item.answer).length : 0
  const editableChecklist = permit ? permit.can.edit === 'full' || permit.can.edit === 'checklist' : false

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) requestClose() }}>
      <DialogContent variant="full" hideClose aria-describedby={undefined} className="flex flex-col">
        <div className="sticky top-0 z-20 border-b border-line bg-surface">
          <div className="mx-auto flex max-w-[1240px] items-center gap-3 px-4 py-3 sm:px-6">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-mono text-label font-bold text-ink-3">{permit?.record.code ?? 'Permit'}</span>
                {permit && <Badge tone={tone} dot>{permit.progress.status}</Badge>}
              </div>
              <DialogTitle className="truncate text-sub sm:text-title">{permit ? `${permit.type.title}: ${permit.record.name}` : 'Permit to Work'}</DialogTitle>
              <DialogDescription className="sr-only">The permit document, its checklist, signatures and history.</DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button variant="ghost" icon={<CircleHelp size={16} />} onClick={() => setGuideOpen((value) => !value)} aria-expanded={guideOpen} className="hidden sm:inline-flex">How it works</Button>
              <IconButton label="How it works" className="sm:hidden" onClick={() => setGuideOpen((value) => !value)}><CircleHelp size={16} /></IconButton>
              <Button variant="secondary" icon={<Printer size={16} />} onClick={() => setPrinting(true)} disabled={!permit} className="hidden sm:inline-flex">Print</Button>
              <IconButton label="Print the permit" className="sm:hidden" onClick={() => setPrinting(true)} disabled={!permit}><Printer size={16} /></IconButton>
              <IconButton label="Close the permit" onClick={requestClose}><X size={18} /></IconButton>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[1240px] flex-1 space-y-5 px-3 py-4 sm:px-6 sm:py-6">
          {permitQuery.isLoading && (
            <div className="space-y-3" aria-busy="true" aria-label="Loading the permit">
              <Skeleton className="h-20" /><Skeleton className="h-28" /><Skeleton className="h-[480px]" />
            </div>
          )}
          {permitQuery.isError && <ErrorState message={(permitQuery.error as Error).message} onRetry={() => void permitQuery.refetch()} />}

          {permit && current && next && (
            <>
              {guideOpen && <PermitGuide onClose={hideGuide} />}

              {permit.progress.banner && (
                <InlineAlert tone={permit.progress.banner.tone === 'neutral' ? 'info' : permit.progress.banner.tone} title={permit.progress.banner.title}>
                  {permit.progress.banner.detail}{permit.progress.banner.at ? `. ${formatSiteTime(permit.progress.banner.at, permit.org.timeZone)}` : ''}
                </InlineAlert>
              )}

              <PermitStepper steps={permit.progress.steps} timeZone={permit.org.timeZone} />

              <section aria-labelledby="ptw-next-title" className={cn('surface p-4 sm:p-5', next.byYou && 'border-action')}>
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-label font-semibold text-ink-2">Next step</span>
                      {next.who && (next.byYou ? <Badge tone="gold" icon={<UserRound size={13} />}>Your turn</Badge> : <Badge tone="neutral" icon={<UserRound size={13} />}>{next.who}</Badge>)}
                    </div>
                    <h3 id="ptw-next-title" className="mt-1 font-display text-title font-semibold leading-snug text-ink">{next.title}</h3>
                    {next.missing.length > 0 && (
                      <div className="mt-2.5">
                        <div className="text-label font-semibold text-ink-2">Still needed:</div>
                        <ul className="mt-1 space-y-1 text-ui text-ink">
                          {next.missing.slice(0, 8).map((item) => (
                            <li key={item} className="flex gap-2"><ShieldAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />{item}</li>
                          ))}
                          {next.missing.length > 8 && <li className="pl-6 text-ink-3">and {next.missing.length - 8} more</li>}
                        </ul>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {permit.can.edit !== 'none' && <Button variant="secondary" icon={<ClipboardList size={14} />} onClick={() => goTo('details')}>Fill in the details</Button>}
                          {editableChecklist && <Button variant="secondary" icon={<ListChecks size={14} />} onClick={() => goTo('checklist')}>Open the checklist</Button>}
                        </div>
                      </div>
                    )}
                    {next.blocked && !next.byYou && <p className="mt-2 text-ui text-ink-3">{next.blocked}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {nextSign && (
                      <Button variant={next.slot === 'approve' || next.slot === 'closure' ? 'success' : 'primary'} icon={<PenLine size={15} />} disabled={!nextSign.allowed || saving} loading={saving} onClick={() => void openSign(nextSign.slot)}>
                        {SIGN_BUTTON_LABELS[nextSign.slot]}
                      </Button>
                    )}
                    {nextAction && (
                      <Button variant="primary" icon={<ArrowRight size={15} />} disabled={Boolean(nextAction.blocked) || dirty} onClick={() => setAction(nextAction)} title={nextAction.blocked || (dirty ? 'Save your changes first' : undefined)}>
                        {nextAction.label}
                      </Button>
                    )}
                  </div>
                </div>
                {(otherSigns.length > 0 || otherActions.length > 0) && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
                    <span className="mr-1 text-label font-semibold text-ink-3">Other steps</span>
                    {otherSigns.map((entry) => (
                      <Button key={entry.slot} variant="secondary" icon={<PenLine size={14} />} onClick={() => void openSign(entry.slot)}>{SIGN_BUTTON_LABELS[entry.slot]}</Button>
                    ))}
                    {otherActions.map((entry) => (
                      <Button
                        key={entry.action}
                        variant={['cancel_permit', 'suspend_permit', 'reject_permit'].includes(entry.action) ? 'outline' : 'secondary'}
                        className={['cancel_permit', 'suspend_permit', 'reject_permit'].includes(entry.action) ? 'text-critical' : undefined}
                        disabled={Boolean(entry.blocked) || dirty}
                        title={entry.blocked || (dirty ? 'Save your changes first' : undefined)}
                        onClick={() => setAction(entry)}
                      >
                        {entry.label}
                      </Button>
                    ))}
                  </div>
                )}
              </section>

              <div id="ptw-tabs" className="scroll-mt-20">
                <Tabs
                  value={activeTab}
                  onValueChange={(value) => setTab(value as TabId)}
                  tabs={[
                    { id: 'document', label: 'Permit document', icon: <FileText size={14} /> },
                    { id: 'details', label: permit.can.edit === 'none' ? 'Details' : 'Fill in', icon: <ClipboardList size={14} /> },
                    { id: 'checklist', label: 'Checklist', icon: <ListChecks size={14} />, count: answered },
                    { id: 'history', label: 'History', icon: <History size={14} />, count: permit.history.length },
                  ]}
                />
              </div>

              <div role="tabpanel" aria-label={activeTab === 'document' ? 'Permit document' : activeTab === 'details' ? 'Permit details' : activeTab === 'checklist' ? 'Checklist' : 'History'} className={cn(dirty && activeTab !== 'document' && activeTab !== 'history' && 'pb-20')}>
                {activeTab === 'document' && (
                  <div className="rounded-xl bg-surface-3 p-2 sm:p-6">
                    {dirty && <div className="mb-3"><InlineAlert tone="warning" title="You have unsaved changes">The document shows what is saved. Save your changes to see them here.</InlineAlert></div>}
                    <PermitDocumentView permit={permit} onSign={(slot) => void openSign(slot)} />
                  </div>
                )}
                {activeTab === 'details' && <PermitDetailsForm permit={permit} draft={current} onChange={setDraft} scope={permit.can.edit} />}
                {activeTab === 'checklist' && (
                  <div className="space-y-3">
                    <PermitChecklistEditor permit={permit} draft={current} onChange={setDraft} editable={editableChecklist} />
                    {permit.can.manageChecklists && (
                      <p className="text-ui text-ink-3">
                        Want your own checklist for {permit.type.title.toLowerCase()} permits?{' '}
                        <button type="button" className="font-semibold text-action underline-offset-2 hover:underline" onClick={() => { if (!dirty) { onClose(); navigate('permit-checklists') } else setConfirmClose(true) }}>Upload it from Excel</button>.
                        {' '}New permits will use it.
                      </p>
                    )}
                  </div>
                )}
                {activeTab === 'history' && <HistoryList permit={permit} />}
              </div>
            </>
          )}
        </div>

        {permit && dirty && activeTab !== 'document' && activeTab !== 'history' && (
          <div className="sticky bottom-0 z-20 border-t border-line bg-surface" role="region" aria-label="Save changes">
            <div className="mx-auto max-w-[1240px] space-y-2 px-4 py-3 sm:px-6">
              {saveError && (
                <InlineAlert tone="critical" title={saveError.message}>
                  {saveError.details.length ? <ul className="list-disc space-y-0.5 pl-4">{saveError.details.map((item) => <li key={item}>{item}</li>)}</ul> : 'Nothing was saved.'}
                </InlineAlert>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ui font-semibold text-ink-2">You have unsaved changes</span>
                <div className="flex gap-2">
                  <Button variant="ghost" icon={<Undo2 size={14} />} onClick={() => { setDraft(null); setSaveError(null) }} disabled={saving}>Discard</Button>
                  <Button variant="primary" icon={<Save size={14} />} loading={saving} onClick={() => void save()}>Save changes</Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {permit && signSlot && (
          <SignDialog
            key={`${signSlot}-${permit.record.version}`}
            open
            onClose={() => setSignSlot(null)}
            permit={permit}
            slot={signSlot}
            onSigned={(result) => {
              apply(result)
              const [title, description] = SIGNED_TOAST[signSlot]
              toast.success(title, description)
              setSignSlot(null)
              setTab('document')
            }}
          />
        )}
        {permit && action && (
          <PermitActionDialog
            key={`${action.action}-${permit.record.version}`}
            open
            onClose={() => setAction(null)}
            permit={permit}
            action={action}
            onDone={(result) => {
              apply(result)
              toast.success(ACTION_TOAST[action.action] ?? 'Done', `${result.record.code} is now ${result.record.status.toLowerCase()}.`)
              setAction(null)
            }}
          />
        )}
        <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
          <DialogContent variant="center">
            <DialogHeader>
              <DialogTitle>Save your changes?</DialogTitle>
              <DialogDescription>You changed this permit but did not save.</DialogDescription>
            </DialogHeader>
            <DialogBody className="text-ui text-ink-2">If you close now, your changes are lost.</DialogBody>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setConfirmClose(false)}>Keep editing</Button>
              <Button variant="danger" onClick={() => { setConfirmClose(false); setDraft(null); onClose() }}>Close without saving</Button>
              <Button variant="primary" loading={saving} onClick={async () => { if (await save()) { setConfirmClose(false); onClose() } else setConfirmClose(false) }}>Save and close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {permit && printing && <PermitPrint permit={permit} onDone={stopPrinting} />}
      </DialogContent>
    </Dialog>
  )
}
