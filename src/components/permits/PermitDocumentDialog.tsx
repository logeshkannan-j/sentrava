import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../../lib/app-context'
import { getPermit, savePermitDocument } from '../../lib/permit-api'
import { formatSiteTime, permitStatusTone } from '../../lib/permit-format'
import type { PermitActionCapability, PermitPayload, SignatureSlot } from '../../lib/permit-types'
import { cn } from '../../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { DropdownMenuItem, MoreMenu } from '../ui/menu'
import { Badge, Button, IconButton, Panel, SignMark } from '../ui/primitives'
import { ErrorState, InlineAlert, Skeleton } from '../ui/states'
import { Tabs } from '../ui/tabs'
import { useToast } from '../ui/toast'
import { PermitActionDialog } from './PermitActionDialog'
import { PermitDocumentView } from './PermitDocumentView'
import { buildSavePayload, draftFromPermit, type PermitDraft } from '../../lib/permit-draft'
import { PermitChecklistEditor, PermitDetailsForm } from './PermitEditor'
import { PermitStepper } from './PermitStepper'
import { SIGN_LABELS } from './sign-labels'
import { SignDialog } from './SignDialog'

type TabId = 'document' | 'details' | 'checklist' | 'history'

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

/** Steps that stop work, send the permit back or cancel it: shown in red in the menu. */
const STOPPING = ['cancel_permit', 'suspend_permit', 'reject_permit']

function HistoryList({ permit }: { permit: PermitPayload }) {
  const timeZone = permit.org.timeZone
  return (
    <Panel bodyClassName="space-y-6">
      {permit.history.length > 0 && (
        <ol className="space-y-4" aria-label="Permit history">
          {permit.history.map((event) => {
            const signed = Boolean(event.evidence?.e_signature)
            return (
              <li key={event.id} className="flex gap-3">
                <SignMark tone={signed ? 'success' : 'info'} size={12} className="mt-[0.4rem]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-ui font-semibold text-ink">{event.label}</span>
                    {signed && <Badge tone="success">Signed</Badge>}
                  </div>
                  <div className="mt-0.5 text-label text-ink-2">
                    {event.actorName}{event.actorRoleLabel ? `, ${event.actorRoleLabel}` : ''}, {formatSiteTime(event.createdAt, timeZone)}
                    {event.fromStatus !== event.toStatus && <>. {event.fromStatus} to {event.toStatus}</>}
                  </div>
                  {event.reason && <p className="mt-1 text-ui leading-relaxed text-ink">{event.reason}</p>}
                  {typeof event.evidence?.document_fingerprint === 'string' && <div className="tabular mt-0.5 text-meta text-ink-3">Content code {event.evidence.document_fingerprint}</div>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {permit.voided.length > 0 && (
        <section aria-labelledby="ptw-voided">
          <h3 id="ptw-voided" className="text-label font-semibold text-ink-2">Cancelled signatures</h3>
          <ul className="mt-1 divide-y divide-line-soft">
            {permit.voided.map((signature) => (
              <li key={signature.id} className="flex flex-wrap items-center gap-3 py-2.5">
                {signature.image ? <img src={signature.image} alt={`Cancelled signature of ${signature.signerName}`} className="h-8 w-24 rounded-sm bg-white object-contain opacity-60" /> : null}
                <div className="min-w-0 text-ui">
                  <div className="font-semibold text-ink line-through decoration-critical/60">{signature.label}, {signature.signerName}</div>
                  <div className="text-label text-ink-2">Signed {formatSiteTime(signature.signedAt, timeZone)}. Cancelled {formatSiteTime(signature.voidedAt, timeZone)}{signature.voidReason ? `. ${signature.voidReason}` : ''}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Panel>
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
  const { projectId } = useApp()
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
  const stopPrinting = useCallback(() => setPrinting(false), [])
  const baseDraft = useMemo(() => (permit ? draftFromPermit(permit) : null), [permit])
  const current = draft ?? baseDraft
  const dirty = draft !== null
  const hasHistory = permit ? permit.history.length > 0 || permit.voided.length > 0 : false
  const wantedTab: TabId = tab ?? (permit ? defaultTab(permit) : 'document')
  const activeTab: TabId = wantedTab === 'history' && !hasHistory ? 'document' : wantedTab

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
      toast.success('Permit saved')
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

  const tone = permit ? permitStatusTone(permit.progress.status) : 'neutral'
  const next = permit?.progress.next
  const nextSign = next?.slot ? permit?.can.sign.find((entry) => entry.slot === next.slot) : undefined
  const nextAction = next?.action ? permit?.can.actions.find((entry) => entry.action === next.action) : undefined
  const otherSigns = permit ? permit.can.sign.filter((entry) => entry.allowed && entry.slot !== next?.slot) : []
  const otherActions = permit ? permit.can.actions.filter((entry) => entry.action !== next?.action) : []
  const editableChecklist = permit ? permit.can.edit === 'full' || permit.can.edit === 'checklist' : false

  const others = [
    ...otherSigns.map((entry) => ({ key: entry.slot, label: SIGN_LABELS[entry.slot], why: '', danger: false, run: () => { void openSign(entry.slot) } })),
    ...otherActions.map((entry) => ({ key: entry.action, label: entry.label, why: entry.blocked || (dirty ? 'Save your changes first.' : ''), danger: STOPPING.includes(entry.action), run: () => setAction(entry) })),
  ]
  const editing = dirty && activeTab !== 'document' && activeTab !== 'history'

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value) requestClose() }}>
      <DialogContent variant="full" hideClose aria-describedby={undefined} className="flex flex-col">
        <div className="sticky top-0 z-20 border-b border-line-soft bg-surface">
          <div className="mx-auto flex max-w-[1240px] items-center gap-3 px-4 py-3 sm:px-6">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-sub sm:text-title">{permit ? permit.record.name : 'Permit to work'}</DialogTitle>
              {permit && (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-ink-2">
                  <span>{permit.type.title}</span>
                  <span className="tabular text-ink-3">{permit.record.code}</span>
                  <Badge tone={tone} dot>{permit.progress.status}</Badge>
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button variant="ghost" icon={<Printer size={16} />} onClick={() => setPrinting(true)} disabled={!permit} className="hidden sm:inline-flex">Print</Button>
              <IconButton label="Print" className="sm:hidden" onClick={() => setPrinting(true)} disabled={!permit}><Printer size={17} /></IconButton>
              <IconButton label="Close" onClick={requestClose}><X size={18} /></IconButton>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[1240px] flex-1 space-y-5 px-3 py-4 sm:px-6 sm:py-6">
          {permitQuery.isPending && (
            <div className="space-y-3" aria-busy="true" aria-label="Loading the permit">
              <Skeleton className="h-28" /><Skeleton className="h-[480px]" />
            </div>
          )}
          {permitQuery.isError && <ErrorState message={(permitQuery.error as Error).message} onRetry={() => void permitQuery.refetch()} />}

          {permit && current && next && (
            <>
              {permit.progress.banner && (
                <InlineAlert tone={permit.progress.banner.tone === 'neutral' ? 'info' : permit.progress.banner.tone} title={permit.progress.banner.title}>
                  {permit.progress.banner.detail}{permit.progress.banner.at ? `. ${formatSiteTime(permit.progress.banner.at, permit.org.timeZone)}` : ''}
                </InlineAlert>
              )}

              {/* Where the permit is and what comes next: the six steps, then the next step with its one button. */}
              <section aria-labelledby="ptw-next-title" className="surface overflow-hidden">
                <PermitStepper steps={permit.progress.steps} timeZone={permit.org.timeZone} className="border-b border-line-soft" />
                <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <h3 id="ptw-next-title" className="font-display text-sub font-semibold leading-snug text-ink">{next.title}</h3>
                    {next.byYou
                      ? <Badge tone="info" className="mt-1.5">Your turn</Badge>
                      : next.who ? <p className="mt-1 text-label text-ink-2">{next.blocked || `Waiting for the ${next.who.charAt(0).toLowerCase()}${next.who.slice(1)}.`}</p> : null}
                    {next.missing.length > 0 && (
                      <div className="mt-3">
                        <div className="text-label font-semibold text-ink-2">Still needed</div>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ui leading-relaxed text-ink marker:text-warning">
                          {next.missing.slice(0, 8).map((item) => <li key={item}>{item}</li>)}
                          {next.missing.length > 8 && <li className="list-none text-ink-3">and {next.missing.length - 8} more</li>}
                        </ul>
                      </div>
                    )}
                  </div>
                  {(nextSign || nextAction || others.length > 0) && (
                    <div className="flex shrink-0 items-center gap-2">
                      {nextSign && (
                        <Button variant={dirty ? 'secondary' : 'primary'} disabled={!nextSign.allowed || saving} loading={saving} onClick={() => void openSign(nextSign.slot)} className="min-w-0 flex-1 lg:flex-none">
                          {SIGN_LABELS[nextSign.slot]}
                        </Button>
                      )}
                      {nextAction && (
                        <Button variant="primary" disabled={Boolean(nextAction.blocked) || dirty} onClick={() => setAction(nextAction)} title={nextAction.blocked || (dirty ? 'Save your changes first' : undefined)} className="min-w-0 flex-1 lg:flex-none">
                          {nextAction.label}
                        </Button>
                      )}
                      {others.length > 0 && (
                        <MoreMenu label="Other steps" className="border border-line-control">
                          {others.map((entry) => (
                            <DropdownMenuItem key={entry.key} disabled={Boolean(entry.why)} onSelect={entry.run} className={cn('flex-col items-start gap-0', entry.danger && 'text-critical')}>
                              <span>{entry.label}</span>
                              {entry.why && <span className="max-w-[16rem] text-meta font-normal leading-snug text-ink-2">{entry.why}</span>}
                            </DropdownMenuItem>
                          ))}
                        </MoreMenu>
                      )}
                    </div>
                  )}
                </div>
              </section>

              <div id="ptw-tabs" className="scroll-mt-20">
                <Tabs
                  value={activeTab}
                  onValueChange={(value) => setTab(value as TabId)}
                  tabs={[
                    { id: 'document', label: 'Permit' },
                    { id: 'details', label: 'Details' },
                    { id: 'checklist', label: 'Checklist' },
                    ...(hasHistory ? [{ id: 'history', label: 'History' }] : []),
                  ]}
                />
              </div>

              <div role="tabpanel" aria-label={activeTab === 'document' ? 'Permit' : activeTab === 'details' ? 'Details' : activeTab === 'checklist' ? 'Checklist' : 'History'} className={cn(editing && 'pb-20')}>
                {activeTab === 'document' && (
                  <div className="space-y-3">
                    {dirty && <InlineAlert tone="warning">This shows the permit as last saved. Save your changes to see them here.</InlineAlert>}
                    <div className="rounded-2xl bg-surface-2 p-2 sm:p-6">
                      <PermitDocumentView permit={permit} onSign={(slot) => void openSign(slot)} />
                    </div>
                  </div>
                )}
                {activeTab === 'details' && <PermitDetailsForm permit={permit} draft={current} onChange={setDraft} scope={permit.can.edit} />}
                {activeTab === 'checklist' && <PermitChecklistEditor permit={permit} draft={current} onChange={setDraft} editable={editableChecklist} />}
                {activeTab === 'history' && <HistoryList permit={permit} />}
              </div>
            </>
          )}
        </div>

        {permit && editing && (
          <div className="sticky bottom-0 z-20 border-t border-line bg-surface" role="region" aria-label="Unsaved changes">
            <div className="mx-auto max-w-[1240px] space-y-2 px-4 py-3 sm:px-6">
              {saveError && (
                <InlineAlert tone="critical" title={saveError.message}>
                  {saveError.details.length ? <ul className="list-disc space-y-0.5 pl-4">{saveError.details.map((item) => <li key={item}>{item}</li>)}</ul> : 'Nothing was saved.'}
                </InlineAlert>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ui font-semibold text-ink">Unsaved changes</span>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => { setDraft(null); setSaveError(null) }} disabled={saving}>Discard</Button>
                  <Button variant="primary" loading={saving} onClick={() => void save()}>Save</Button>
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
          <DialogContent variant="center" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>Save your changes?</DialogTitle>
            </DialogHeader>
            <DialogBody className="text-ui text-ink-2">Closing without saving loses what you changed on this permit.</DialogBody>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setConfirmClose(false)}>Keep editing</Button>
              <Button variant="secondary" className="text-critical" onClick={() => { setConfirmClose(false); setDraft(null); onClose() }}>Close without saving</Button>
              <Button variant="primary" loading={saving} onClick={async () => { if (await save()) { setConfirmClose(false); onClose() } else setConfirmClose(false) }}>Save and close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {permit && printing && <PermitPrint permit={permit} onDone={stopPrinting} />}
      </DialogContent>
    </Dialog>
  )
}
