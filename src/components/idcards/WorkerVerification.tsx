import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../../lib/app-context'
import { getRecordWorkflow, transitionRecord } from '../../lib/api'
import type { PhotoIndex } from '../../lib/id-cards'
import { maskId } from '../../lib/record-display'
import type { RecordRow } from '../../lib/types'
import { cn, formatDate, formatRelative, todayISO } from '../../lib/utils'
import { Checkbox } from '../ui/controls'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Badge, Button, Panel, SignMark } from '../ui/primitives'
import { InlineAlert, Skeleton } from '../ui/states'
import { useToast } from '../ui/toast'
import { PersonPhoto } from './PersonPhoto'
import { AWAITING_CHECK, inductionDone } from '../../lib/worker-review'

type Meta = Record<string, unknown>
const group = (worker: RecordRow, key: string): Meta => {
  const value = worker.meta?.[key]
  return value && typeof value === 'object' ? value as Meta : {}
}
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : '')

function ageOn(dateOfBirth: string): number | null {
  const born = new Date(dateOfBirth)
  if (Number.isNaN(born.getTime())) return null
  const now = new Date()
  let age = now.getFullYear() - born.getFullYear()
  if (now.getMonth() < born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() < born.getDate())) age -= 1
  return age
}

/* ------------------------------------------------------------------------------------------------------------------
 * The list of workers waiting for a check, at the top of the ID cards page
 * ---------------------------------------------------------------------------------------------------------------- */

export function VerificationQueue({ workers, photoIndex, onReview }: { workers: RecordRow[]; photoIndex: PhotoIndex | undefined; onReview: (workerId: string) => void }) {
  if (!workers.length) return null
  return (
    <Panel title="Waiting for your check" count={workers.length} flush>
      <ul className="divide-y divide-line-soft">
        {workers.map((worker) => {
          const sent = text(group(worker, 'registration').submittedAt) || worker.updatedAt
          return (
            <li key={worker.id}>
              <button
                type="button"
                onClick={() => onReview(worker.id)}
                className="group flex min-h-[4.5rem] w-full items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 sm:px-5"
              >
                <PersonPhoto type="worker" id={worker.id} name={worker.name} code={worker.code} index={photoIndex} className="aspect-[4/5] w-11 shrink-0 border border-line" rounded="lg" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui font-semibold text-ink">{worker.name}</span>
                  <span className="mt-0.5 block truncate text-meta text-ink-3">
                    {[worker.trade || 'General worker', worker.owner, sent && `sent ${formatRelative(sent)}`].filter(Boolean).join(', ')}
                  </span>
                </span>
                <span className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg bg-action px-3.5 text-label font-semibold text-on-action transition-colors group-hover:bg-action-hover">
                  Check <ChevronRight size={16} aria-hidden="true" />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

/* ------------------------------------------------------------------------------------------------------------------
 * The check itself: what was registered, and Accept or Reject
 * ---------------------------------------------------------------------------------------------------------------- */

const REJECT_REASONS = ['The ID does not match the person', 'A document is missing or not valid', 'Not fit for work', 'Details are wrong']

function Fact({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta font-semibold text-ink-3">{label}</dt>
      <dd className={cn('mt-0.5 break-words text-ui font-medium', warn ? 'text-critical' : 'text-ink')}>{value || '—'}</dd>
    </div>
  )
}

function Tick({ done, children }: { done: boolean; children: string }) {
  return (
    <li className="flex items-start gap-2.5 py-1.5">
      <SignMark tone={done ? 'success' : 'neutral'} size={12} className="mt-[0.35rem] shrink-0" />
      <span className={cn('text-ui leading-snug', done ? 'text-ink' : 'text-ink-3')}>{children}{done ? '' : ', not ticked'}</span>
    </li>
  )
}

export function VerifyWorkerDialog({ worker, photoIndex, open, onOpenChange, onDone }: {
  worker: RecordRow | null
  photoIndex: PhotoIndex | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone?: (worker: RecordRow) => void
}) {
  return (
    <Dialog open={open && Boolean(worker)} onOpenChange={onOpenChange}>
      <DialogContent variant="wide" aria-describedby={undefined}>
        {worker && <CheckBody key={worker.id} worker={worker} photoIndex={photoIndex} onClose={() => onOpenChange(false)} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  )
}

function CheckBody({ worker, photoIndex, onClose, onDone }: { worker: RecordRow; photoIndex: PhotoIndex | undefined; onClose: () => void; onDone?: (worker: RecordRow) => void }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const { context } = useApp()
  // On the PC without sign-in everyone is the same person, so a check needs someone signed in under their own name.
  const notSignedIn = context?.actorId === 'local-developer'
  const [mode, setMode] = useState<'check' | 'reject'>('check')
  const [seenId, setSeenId] = useState(false)
  const [reason, setReason] = useState('')
  const [otherReason, setOtherReason] = useState('')

  // The server says who may do this step: the person who sent the worker for checking may not.
  const workflowQuery = useQuery({ queryKey: ['record-workflow', worker.id], queryFn: ({ signal }) => getRecordWorkflow(worker.id, signal) })
  const actions = workflowQuery.data?.workflow.actions ?? []
  const verifyStep = actions.find((action) => action.action === 'verify_worker')
  const rejectStep = actions.find((action) => action.action === 'reject_worker')
  const blocked = verifyStep && !verifyStep.allowed ? verifyStep.blocked : null
  const stillWaiting = worker.status === AWAITING_CHECK

  const meta = worker.meta ?? {}
  const documents = group(worker, 'documents')
  const eligibility = group(worker, 'eligibility')
  const induction = group(worker, 'induction')
  const dob = text(meta.dateOfBirth)
  const age = dob ? ageOn(dob) : null
  const idValid = text(meta.validUntil)
  const idExpired = Boolean(idValid) && idValid < todayISO()
  const clearsForSite = inductionDone(worker)

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['records'] }),
    queryClient.invalidateQueries({ queryKey: ['id-cards'] }),
    queryClient.invalidateQueries({ queryKey: ['record-workflow', worker.id] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    queryClient.invalidateQueries({ queryKey: ['audit'] }),
  ])

  const accept = useMutation({
    mutationFn: async () => {
      let record = (await transitionRecord(worker.id, {
        action: 'verify_worker', expectedVersion: worker.version,
        evidence: { identity_checked: true }, reason: 'Original ID seen and matches the worker.',
      })).record
      // The registration already recorded the induction: finish it too, so the card is ready to use.
      if (clearsForSite) {
        record = (await transitionRecord(record.id, { action: 'schedule_induction', expectedVersion: record.version })).record
        record = (await transitionRecord(record.id, {
          action: 'complete_induction', expectedVersion: record.version,
          evidence: { induction_completed: true }, reason: `Induction done on ${formatDate(text(induction.completedOn))}, recorded at registration.`,
        })).record
      }
      return record
    },
    onSuccess: (record) => {
      void refresh()
      toast.success(clearsForSite ? `${worker.name} is cleared for site` : `${worker.name} is verified`, clearsForSite ? 'The ID card is ready to print.' : 'The induction is still to do.')
      onDone?.(record)
      onClose()
    },
    onError: (error) => { void refresh(); toast.error('The check was not saved', (error as Error).message) },
  })

  const rejectReason = reason === 'Other' ? otherReason.trim() : reason
  const reject = useMutation({
    mutationFn: async () => (await transitionRecord(worker.id, { action: 'reject_worker', expectedVersion: worker.version, reason: rejectReason })).record,
    onSuccess: (record) => {
      void refresh()
      toast.success(`${worker.name} was sent back`, 'Fix the details, then send the worker for verification again.')
      onDone?.(record)
      onClose()
    },
    onError: (error) => toast.error('The worker was not sent back', (error as Error).message),
  })
  const busy = accept.isPending || reject.isPending

  return (
    <>
      <DialogHeader className="flex-row items-center gap-4">
        <PersonPhoto type="worker" id={worker.id} name={worker.name} code={worker.code} index={photoIndex} className="aspect-[4/5] w-16 shrink-0 border border-line sm:w-20" rounded="lg" />
        <div className="min-w-0">
          <DialogTitle className="truncate">{worker.name}</DialogTitle>
          <DialogDescription className="mt-0.5">{[worker.trade || 'General worker', worker.owner].filter(Boolean).join(', ')}</DialogDescription>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="font-mono text-meta font-semibold text-ink-2">{worker.code}</span>
            <Badge tone={stillWaiting ? 'warning' : 'neutral'}>{stillWaiting ? 'Waiting for check' : worker.status}</Badge>
          </div>
        </div>
      </DialogHeader>

      {mode === 'check' ? (
        <DialogBody className="space-y-5">
          <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5 sm:grid-cols-3">
            <Fact label="Government ID" value={[text(meta.idType), text(meta.idNumber) && maskId(text(meta.idNumber))].filter(Boolean).join(', ')} />
            <Fact label="ID valid until" value={idValid ? `${formatDate(idValid)}${idExpired ? ', expired' : ''}` : ''} warn={idExpired} />
            <Fact label="Age" value={age === null ? '' : `${age} years${age < 18 ? ', under 18' : ''}`} warn={age !== null && age < 18} />
            <Fact label="Phone" value={text(meta.phone)} />
            <Fact label="Blood group" value={text(meta.bloodGroup)} />
            <Fact label="Emergency contact" value={text(meta.emergencyContact)} />
          </dl>

          <div>
            <h3 className="text-label font-semibold text-ink-2">Ticked at registration</h3>
            <ul className="mt-1 grid gap-x-6 sm:grid-cols-2">
              <Tick done={documents.idOriginalChecked === true}>Original ID seen</Tick>
              <Tick done={documents.medicalFitness === true || eligibility.medicalConfirmed === true}>Fit for work</Tick>
              <Tick done={documents.policeVerification === true}>Police verification</Tick>
              <Tick done={eligibility.rightToWorkConfirmed === true}>Right to work</Tick>
              <Tick done={eligibility.ageConfirmed === true}>Age confirmed</Tick>
              <Tick done={clearsForSite}>{text(induction.completedOn) ? `Induction done ${formatDate(text(induction.completedOn))}` : 'Induction done'}</Tick>
            </ul>
          </div>

          {workflowQuery.isLoading ? <Skeleton className="h-12 w-full" /> : !stillWaiting ? (
            <InlineAlert tone="info" title="Already checked">This worker is {worker.status.toLowerCase()} now.</InlineAlert>
          ) : blocked ? (
            <InlineAlert tone="warning" title="Someone else must check this worker">{blocked}{notSignedIn ? ' Sign in under their own name, for example as the HR manager, to check.' : ''}</InlineAlert>
          ) : (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line-control p-3.5 transition-colors hover:bg-surface-2 has-[[data-state=checked]]:border-action has-[[data-state=checked]]:bg-tile-info">
              <Checkbox checked={seenId} onCheckedChange={(value) => setSeenId(value === true)} className="mt-0.5" />
              <span className="text-ui leading-snug text-ink">I have seen the original ID, and it matches this person.</span>
            </label>
          )}
        </DialogBody>
      ) : (
        <DialogBody className="space-y-4">
          <fieldset>
            <legend className="label">Why is this worker sent back?</legend>
            <div className="flex flex-wrap gap-2">
              {[...REJECT_REASONS, 'Other'].map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={reason === option}
                  onClick={() => setReason(option)}
                  className={cn('min-h-10 rounded-lg border px-3 text-label font-semibold transition-colors', reason === option ? 'border-critical bg-tile-critical text-ink' : 'border-line-control text-ink-2 hover:bg-surface-2')}
                >
                  {option}
                </button>
              ))}
            </div>
          </fieldset>
          {reason === 'Other' && (
            <div>
              <label htmlFor="reject-reason" className="label">Reason</label>
              <textarea id="reject-reason" className="field min-h-20" value={otherReason} onChange={(event) => setOtherReason(event.target.value)} maxLength={300} placeholder="What needs to be fixed" />
            </div>
          )}
          <p className="text-label leading-snug text-ink-3">The worker cannot get through the gate until the details are fixed and checked again.</p>
        </DialogBody>
      )}

      <DialogFooter className="justify-between">
        {mode === 'check' ? (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>Close</Button>
            {stillWaiting && !blocked && !workflowQuery.isLoading && (
              <div className="flex flex-wrap gap-2">
                {rejectStep?.allowed && <Button variant="secondary" icon={<X size={16} />} onClick={() => setMode('reject')} disabled={busy}>Reject</Button>}
                <Button variant="primary" icon={clearsForSite ? <ShieldCheck size={16} /> : <Check size={16} />} onClick={() => accept.mutate()} disabled={!seenId || busy} loading={accept.isPending}>
                  {clearsForSite ? 'Accept and clear' : 'Accept'}
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setMode('check')} disabled={busy}>Back</Button>
            <Button variant="danger" icon={<X size={16} />} onClick={() => reject.mutate()} disabled={rejectReason.length < 8 || busy} loading={reject.isPending}>Reject worker</Button>
          </>
        )}
      </DialogFooter>
    </>
  )
}
