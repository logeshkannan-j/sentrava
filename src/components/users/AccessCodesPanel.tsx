import { useMemo, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Copy, Mail, Plus, Ticket } from 'lucide-react'
import { createAccessCode, emailAccessCode, getAccessCodes, revokeAccessCode } from '../../lib/api'
import type { AccessCode, AccessCodeStatus, AccessType, MailStatus, ProjectSummary } from '../../lib/types'
import { useCopyToClipboard } from '../../lib/hooks'
import { cn, formatDate, formatRelative } from '../../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { DropdownMenuItem, DropdownMenuSeparator, MoreMenu } from '../ui/menu'
import { Badge, Button, Panel } from '../ui/primitives'
import { Checkbox } from '../ui/controls'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../ui/states'
import { SegmentedControl } from '../ui/tabs'
import { useToast } from '../ui/toast'

const MAIN_TYPES = ['staff', 'contractor', 'store', 'security']
const EXPIRY_CHOICES = [1, 3, 7, 14, 30]

const STATUS_VIEW: Record<AccessCodeStatus, { label: string; tone: 'gold' | 'success' | 'neutral' | 'critical' }> = {
  waiting: { label: 'Waiting', tone: 'gold' },
  used: { label: 'Used', tone: 'success' },
  expired: { label: 'Expired', tone: 'neutral' },
  revoked: { label: 'Cancelled', tone: 'critical' },
}

function appAddress() {
  return `${window.location.origin}${window.location.pathname}`.replace(/\/+$/, '')
}

function projectText(ids: string[] | '*', names: Map<string, string>) {
  if (ids === '*') return 'All projects'
  if (!ids.length) return 'No projects'
  return ids.map((id) => names.get(id) ?? id).join(', ')
}

/** A ready-to-paste message for WhatsApp or SMS. */
function accessCodeMessage(code: AccessCode, names: Map<string, string>) {
  const link = `${appAddress()}/#activate=${code.code}`
  return [
    `Hello ${code.name}, here is your SANTRA access code: ${code.code}`,
    '',
    `1. Open ${link}`,
    '2. Check the code, then pick your username and password.',
    '',
    `You will join as ${code.accessLabel} (${projectText(code.projectIds, names)}). The code works once, until ${formatDate(code.expiresAt)}.`,
  ].join('\n')
}

function expiryText(code: AccessCode) {
  if (code.status === 'used') return code.usedAt ? `Used ${formatRelative(code.usedAt)}${code.usedByUsername ? ` by ${code.usedByUsername}` : ''}` : 'Used'
  if (code.status === 'revoked') return code.revokedAt ? `Cancelled ${formatRelative(code.revokedAt)}` : 'Cancelled'
  if (code.status === 'expired') return `Ended ${formatDate(code.expiresAt)}`
  const days = Math.ceil((new Date(code.expiresAt).getTime() - Date.now()) / 86_400_000)
  return days <= 1 ? 'Ends within a day' : `Ends in ${days} days, on ${formatDate(code.expiresAt)}`
}

/** One choice in a row of either/or tiles. The chosen one is tinted and ticked: solid blue is kept for the button that saves. */
function ChoiceTile({ name, value, checked, onChoose, className, children }: { name: string; value: string; checked: boolean; onChoose: () => void; className?: string; children: string }) {
  return (
    <label className={cn('flex min-h-11 cursor-pointer items-center justify-between gap-1 rounded-lg border px-3 text-ui font-semibold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus', checked ? 'border-action bg-info-soft text-ink' : 'border-line-control bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink', className)}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChoose} className="sr-only" />
      {children}
      {checked && <Check size={15} className="shrink-0 text-action" aria-hidden="true" />}
    </label>
  )
}

// ---------- Create dialog ----------

function CreateCodeDialog({ open, onClose, accessTypes, email, projects, projectNames, onCreated }: {
  open: boolean
  onClose: () => void
  accessTypes: AccessType[]
  email: MailStatus | undefined
  projects: ProjectSummary[]
  projectNames: Map<string, string>
  onCreated: () => void
}) {
  const toast = useToast()
  const [copied, copy] = useCopyToClipboard()
  const [name, setName] = useState('')
  const [personEmail, setPersonEmail] = useState('')
  const [accessType, setAccessType] = useState('staff')
  const [allProjects, setAllProjects] = useState(false)
  const [selectedProjects, setSelectedProjects] = useState<string[]>([])
  const [days, setDays] = useState(7)
  const [sendEmail, setSendEmail] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ code: AccessCode; emailed: boolean; emailError: string | null } | null>(null)
  const emailReady = Boolean(email?.enabled)
  const otherTypes = accessTypes.filter((type) => !MAIN_TYPES.includes(type.id))
  const mainTypes = MAIN_TYPES.map((id) => accessTypes.find((type) => type.id === id)).filter((type): type is AccessType => Boolean(type))
  const chosen = accessTypes.find((type) => type.id === accessType)
  const isOther = !MAIN_TYPES.includes(accessType)
  // With one project there is nothing to choose: the code is for that project.
  const chooseProjects = projects.length > 1

  const reset = () => {
    setName('')
    setPersonEmail('')
    setAccessType('staff')
    setAllProjects(false)
    setSelectedProjects(projects.length ? [projects[0].id] : [])
    setDays(7)
    setSendEmail(true)
    setError(null)
    setResult(null)
  }

  // Start fresh every time the dialog opens.
  const [lastOpen, setLastOpen] = useState(false)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open) reset()
  }

  const toggleProject = (id: string) => setSelectedProjects((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (name.trim().length < 2) { setError('Enter the person’s name.'); return }
    if (personEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personEmail.trim())) { setError('Enter a full email address, like name@example.com, or leave it empty.'); return }
    if (!allProjects && selectedProjects.length === 0) { setError(chooseProjects ? 'Choose at least one project.' : 'Add a project before making access codes.'); return }
    setSaving(true)
    try {
      const created = await createAccessCode({
        name: name.trim(), email: personEmail.trim() || undefined, accessType, projectIds: allProjects ? '*' : selectedProjects,
        expiresInDays: days, sendEmail: emailReady && sendEmail && Boolean(personEmail.trim()), appUrl: appAddress(),
      })
      setResult(created)
      onCreated()
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const copyText = async (text: string, label: string) => {
    if (await copy(text, label)) toast.success(label === 'code' ? 'Code copied' : 'Message copied')
    else toast.error('Could not copy', 'Select the text and copy it by hand.')
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <DialogContent variant="wide" className="max-w-[620px]">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>Access code ready</DialogTitle>
              <DialogDescription>For {result.code.name.replace(/\.+$/, '')}. It works once, until {formatDate(result.code.expiresAt)}.</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl bg-surface-2 px-4 py-3.5">
                <div className="min-w-0">
                  <div className="tabular font-display text-h2 font-bold leading-tight text-ink" aria-label={`Access code ${result.code.code.split('').join(' ')}`}>{result.code.code}</div>
                  <div className="mt-0.5 text-label text-ink-2">{result.code.accessLabel}{chooseProjects ? `, ${projectText(result.code.projectIds, projectNames)}` : ''}</div>
                </div>
                <Button variant="secondary" icon={copied === 'code' ? <Check size={15} /> : <Copy size={15} />} onClick={() => { void copyText(result.code.code, 'code') }}>{copied === 'code' ? 'Copied' : 'Copy code'}</Button>
              </div>
              {result.emailed && <InlineAlert tone="success">Emailed to {result.code.email}.</InlineAlert>}
              {result.emailError && <InlineAlert tone="warning" title="Not emailed">{result.emailError}</InlineAlert>}
              <div>
                <label htmlFor="access-code-message" className="label">Message to send</label>
                <textarea id="access-code-message" readOnly value={accessCodeMessage(result.code, projectNames)} rows={7} className="field resize-none text-ui leading-relaxed" onFocus={(event) => event.currentTarget.select()} />
              </div>
            </DialogBody>
            <DialogFooter className="sticky bottom-0 bg-surface">
              <Button variant="ghost" className="mr-auto" icon={<Plus size={15} />} onClick={reset}>Create another</Button>
              <Button variant="secondary" onClick={onClose}>Done</Button>
              <Button variant="primary" icon={copied === 'message' ? <Check size={15} /> : <Copy size={15} />} onClick={() => { void copyText(accessCodeMessage(result.code, projectNames), 'message') }}>{copied === 'message' ? 'Copied' : 'Copy message'}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>New access code</DialogTitle>
              <DialogDescription>A one-time code the person uses to set up their own sign-in.</DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} noValidate>
              <DialogBody className="space-y-5">
                {error && <InlineAlert tone="critical">{error}</InlineAlert>}
                <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="label">Name</span>
                    <input value={name} onChange={(event) => setName(event.target.value)} className="field" autoComplete="off" autoFocus />
                  </label>
                  <label className="block">
                    <span className="label">Email <span className="font-normal text-ink-3">(optional)</span></span>
                    <input value={personEmail} onChange={(event) => setPersonEmail(event.target.value)} type="email" className="field" placeholder="name@example.com" autoComplete="off" spellCheck={false} />
                  </label>
                </div>

                <fieldset>
                  <legend className="label">Access</legend>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {mainTypes.map((type) => (
                      <ChoiceTile key={type.id} name="access-type" value={type.id} checked={accessType === type.id} onChoose={() => setAccessType(type.id)}>{type.label}</ChoiceTile>
                    ))}
                    {otherTypes.length > 0 && (
                      <ChoiceTile name="access-type" value="other" checked={isOther} onChoose={() => setAccessType(otherTypes[0].id)} className="col-span-2 sm:col-span-1">Other</ChoiceTile>
                    )}
                  </div>
                  {isOther && (
                    <select value={accessType} onChange={(event) => setAccessType(event.target.value)} className="field mt-2" aria-label="Role">
                      {otherTypes.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
                    </select>
                  )}
                  {/* What the chosen access opens: it changes with the choice. */}
                  {chosen && <p className="mt-2 text-label leading-snug text-ink-2">{chosen.description}</p>}
                </fieldset>

                {chooseProjects && (
                  <fieldset>
                    <legend className="label">Projects</legend>
                    <label className="flex min-h-10 cursor-pointer items-center gap-2.5 text-ui text-ink">
                      <Checkbox checked={allProjects} onCheckedChange={(value) => setAllProjects(value === true)} />
                      All projects, and any added later
                    </label>
                    {!allProjects && (
                      <div className="grid gap-x-4 sm:grid-cols-2">
                        {projects.map((project) => (
                          <label key={project.id} className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 text-ui text-ink">
                            <Checkbox checked={selectedProjects.includes(project.id)} onCheckedChange={() => toggleProject(project.id)} />
                            <span className="min-w-0 truncate">{project.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </fieldset>
                )}

                <div className="grid items-end gap-x-3 gap-y-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="label">Works for</span>
                    <select value={days} onChange={(event) => setDays(Number(event.target.value))} className="field">
                      {EXPIRY_CHOICES.map((value) => <option key={value} value={value}>{value === 1 ? '1 day' : `${value} days`}</option>)}
                    </select>
                  </label>
                  {emailReady && (
                    <label className={cn('flex min-h-11 items-center gap-2.5 text-ui', personEmail.trim() ? 'cursor-pointer text-ink' : 'text-ink-3')}>
                      <Checkbox checked={sendEmail && Boolean(personEmail.trim())} disabled={!personEmail.trim()} onCheckedChange={(value) => setSendEmail(value === true)} />
                      Email the code to them
                    </label>
                  )}
                </div>
              </DialogBody>
              <DialogFooter className="sticky bottom-0 bg-surface">
                <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
                <Button type="submit" variant="primary" loading={saving}>Create code</Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------- Panel ----------

/**
 * The access codes list. The page owns the "New access code" button (in its header), so the create dialog is
 * controlled from outside: `creating` opens it, `onCreatingChange` reports when it closes or should open.
 */
export function AccessCodesPanel({ projects, creating, onCreatingChange }: { projects: ProjectSummary[]; creating: boolean; onCreatingChange: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [copied, copy] = useCopyToClipboard()
  const [filter, setFilter] = useState<'waiting' | 'all'>('waiting')
  const setCreating = onCreatingChange
  const [busyId, setBusyId] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<AccessCode | null>(null)
  const codesQuery = useQuery({ queryKey: ['access-codes'], queryFn: ({ signal }) => getAccessCodes(signal), staleTime: 15_000 })
  const codes = useMemo(() => codesQuery.data?.codes ?? [], [codesQuery.data])
  const email = codesQuery.data?.email
  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])
  const multiProject = projects.length > 1
  const waiting = codes.filter((code) => code.status === 'waiting')
  // The choice is worth showing only when its two answers differ: some codes waiting, some finished.
  const canChoose = waiting.length > 0 && waiting.length < codes.length
  const shown = canChoose && filter === 'waiting' ? waiting : codes

  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['access-codes'] }) }

  const sendEmail = async (code: AccessCode) => {
    setBusyId(code.id)
    try {
      await emailAccessCode(code.id, appAddress())
      toast.success('Code emailed', `Sent to ${code.email}.`)
      refresh()
    } catch (caught) {
      toast.error('Could not email the code', (caught as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const confirmRevoke = async () => {
    if (!revoking) return
    const code = revoking
    setBusyId(code.id)
    try {
      await revokeAccessCode(code.id)
      toast.success('Code cancelled', `${code.code} can no longer be used.`)
      setRevoking(null)
      refresh()
    } catch (caught) {
      toast.error('Could not cancel the code', (caught as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const copyText = async (text: string, label: string, what: string) => {
    if (await copy(text, label)) toast.success(what === 'code' ? 'Code copied' : 'Message copied')
    else toast.error('Could not copy', 'Select the text and copy it by hand.')
  }

  const blank = !codesQuery.isLoading && !codesQuery.isError && codes.length === 0

  return (
    <Panel flush className="@container" aria-label="Access codes">
      {canChoose && (
        <div className="border-b border-line-soft px-4 py-3 sm:px-5">
          <SegmentedControl value={filter} onChange={setFilter} options={[{ value: 'waiting', label: 'Waiting' }, { value: 'all', label: 'All' }]} />
        </div>
      )}

      {codesQuery.isError && <div className="p-4"><ErrorState message={(codesQuery.error as Error).message} onRetry={() => { void codesQuery.refetch() }} compact /></div>}
      {codesQuery.isLoading && (
        <div className="divide-y divide-line-soft">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4 px-4 py-3.5 sm:px-5"><Skeleton className="h-8 w-28" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-40" /><Skeleton className="h-2.5 w-56" /></div></div>
          ))}
        </div>
      )}

      {blank && (
        <EmptyState
          icon={<Ticket size={22} strokeWidth={1.7} />}
          title="No access codes yet"
          description="Give a new person a code and they set up their own sign-in."
          action={<Button variant="secondary" icon={<Plus size={15} />} onClick={() => setCreating(true)}>New access code</Button>}
        />
      )}

      {shown.length > 0 && (
        <ul className="divide-y divide-line-soft">
          {shown.map((code) => {
            const view = STATUS_VIEW[code.status]
            const live = code.status === 'waiting'
            return (
              <li key={code.id} className="grid items-center gap-x-5 gap-y-1.5 px-4 py-3 sm:px-5 @3xl:grid-cols-[10.5rem_minmax(0,1fr)_minmax(0,15rem)_12.5rem]">
                <span className={cn('tabular font-display text-sub font-bold', live ? 'text-ink' : 'text-ink-3 line-through decoration-1')}>{code.code}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate text-ui font-semibold text-ink">{code.name}</span>
                    <Badge tone={view.tone}>{view.label}</Badge>
                  </div>
                  <div className="mt-0.5 break-words text-label text-ink-2">{[code.accessLabel, multiProject ? projectText(code.projectIds, projectNames) : '', code.email].filter(Boolean).join(', ')}</div>
                </div>
                <div className="min-w-0 text-label text-ink-2">
                  {expiryText(code)}
                  {code.lastEmailedAt && live && <div className="text-meta text-ink-3">Emailed {formatRelative(code.lastEmailedAt)}</div>}
                </div>
                <div className="flex items-center gap-1 @3xl:justify-end">
                  {live && (
                    <>
                      <Button size="sm" variant="secondary" className="h-10" icon={copied === `msg:${code.id}` ? <Check size={15} /> : <Copy size={15} />} onClick={() => { void copyText(accessCodeMessage(code, projectNames), `msg:${code.id}`, 'message') }}>Copy message</Button>
                      <MoreMenu label={`More for the code for ${code.name}`}>
                        <DropdownMenuItem onSelect={() => { void copyText(code.code, `code:${code.id}`, 'code') }}><Copy size={15} />Copy code only</DropdownMenuItem>
                        {email?.enabled && code.email && (
                          <DropdownMenuItem disabled={busyId === code.id} onSelect={() => { void sendEmail(code) }}><Mail size={15} />{code.lastEmailedAt ? 'Email again' : 'Email code'}</DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => setRevoking(code)} className="text-critical data-[highlighted]:bg-critical-soft data-[highlighted]:text-critical"><Ban size={15} />Cancel code</DropdownMenuItem>
                      </MoreMenu>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <CreateCodeDialog
        open={creating}
        onClose={() => setCreating(false)}
        accessTypes={codesQuery.data?.accessTypes ?? []}
        email={email}
        projects={projects}
        projectNames={projectNames}
        onCreated={refresh}
      />

      <Dialog open={Boolean(revoking)} onOpenChange={(next) => { if (!next && !busyId) setRevoking(null) }}>
        <DialogContent className="max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Cancel this code?</DialogTitle>
            <DialogDescription>{revoking ? `${revoking.name} will not be able to use ${revoking.code}.` : ''}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="sticky bottom-0 bg-surface">
            <Button variant="ghost" onClick={() => setRevoking(null)} disabled={Boolean(busyId)}>Keep it</Button>
            <Button variant="danger" loading={Boolean(busyId)} onClick={() => { void confirmRevoke() }}>Cancel code</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  )
}
