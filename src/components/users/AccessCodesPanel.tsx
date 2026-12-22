import { useMemo, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Copy, Mail, Plus, RefreshCw, Send, Ticket, UserPlus } from 'lucide-react'
import { createAccessCode, emailAccessCode, getAccessCodes, revokeAccessCode } from '../../lib/api'
import type { AccessCode, AccessCodeStatus, AccessType, MailStatus, ProjectSummary } from '../../lib/types'
import { useCopyToClipboard } from '../../lib/hooks'
import { cn, formatDate, formatRelative } from '../../lib/utils'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Badge, Button, SignMark } from '../ui/primitives'
import { Checkbox } from '../ui/controls'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../ui/states'
import { SegmentedControl } from '../ui/tabs'
import { useToast } from '../ui/toast'

const labelClass = 'label'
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
    `Hello ${code.name}, here is your SENTRAVA access code: ${code.code}`,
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
    if (personEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personEmail.trim())) { setError('Enter a valid email address, like name@example.com, or leave it empty.'); return }
    if (!allProjects && selectedProjects.length === 0) { setError('Choose at least one project, or all projects.'); return }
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

  const copyCode = async (text: string, label: string) => {
    if (await copy(text, label)) toast.success(label === 'code' ? 'Code copied' : 'Message copied', label === 'code' ? undefined : 'Paste it into WhatsApp or a text message.')
    else toast.error('Could not copy', 'Select the text and copy it by hand.')
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <DialogContent variant="wide" className="max-w-[620px]">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>Access code ready</DialogTitle>
              <DialogDescription>Give this code to {result.code.name.replace(/\.+$/, '')}. It works once, until {formatDate(result.code.expiresAt)}.</DialogDescription>
            </DialogHeader>
            <DialogBody className="space-y-4">
              <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-surface-2 px-4 py-5 text-center">
                <span className="text-label font-semibold text-ink-2">Access code</span>
                <span className="tabular font-display text-d3 font-bold text-ink" aria-label={`Access code ${result.code.code.split('').join(' ')}`}>{result.code.code}</span>
                <span className="text-ui text-ink-2">{result.code.accessLabel}, {projectText(result.code.projectIds, projectNames)}</span>
                <Button variant="secondary" icon={copied === 'code' ? <Check size={15} /> : <Copy size={15} />} onClick={() => { void copyCode(result.code.code, 'code') }}>{copied === 'code' ? 'Copied' : 'Copy code'}</Button>
              </div>
              {result.emailed && <InlineAlert tone="success" title="Emailed">We sent the code and the steps to {result.code.email}.</InlineAlert>}
              {result.emailError && <InlineAlert tone="warning" title="Not emailed">{result.emailError}</InlineAlert>}
              <div>
                <span className={labelClass}>Message to share</span>
                <textarea readOnly value={accessCodeMessage(result.code, projectNames)} rows={7} className="field resize-none text-ui leading-relaxed" aria-label="Message to share with the person" onFocus={(event) => event.currentTarget.select()} />
                <div className="mt-2 flex justify-end">
                  <Button variant="outline" icon={copied === 'message' ? <Check size={15} /> : <Copy size={15} />} onClick={() => { void copyCode(accessCodeMessage(result.code, projectNames), 'message') }}>{copied === 'message' ? 'Copied' : 'Copy message'}</Button>
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button variant="ghost" icon={<Plus size={15} />} onClick={reset}>Create another</Button>
              <Button variant="primary" icon={<Check size={15} />} onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>New access code</DialogTitle>
              <DialogDescription>The person uses this one-time code to create their own sign-in. They get the access you choose here.</DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} noValidate>
              <DialogBody className="space-y-4">
                {error && <InlineAlert tone="critical" title="Could not create the code">{error}</InlineAlert>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className={labelClass}>Person’s name</span>
                    <input value={name} onChange={(event) => setName(event.target.value)} className="field" placeholder="For example, Ravi Kumar" autoComplete="off" autoFocus />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Email <span className="font-normal text-ink-3">(optional)</span></span>
                    <input value={personEmail} onChange={(event) => setPersonEmail(event.target.value)} type="email" className="field" placeholder="name@example.com" autoComplete="off" spellCheck={false} />
                  </label>
                </div>

                <fieldset>
                  <legend className={labelClass}>What will they do on site?</legend>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {mainTypes.map((type) => (
                      <label key={type.id} className={cn('flex min-h-10 cursor-pointer items-center rounded-lg border px-3 py-2.5 text-left transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus', accessType === type.id ? 'border-action bg-action text-on-action' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2')}>
                        <input type="radio" name="access-type" value={type.id} checked={accessType === type.id} onChange={() => setAccessType(type.id)} className="sr-only" />
                        <span className="flex w-full items-center justify-between gap-1 text-ui font-semibold">{type.label}{accessType === type.id && <Check size={15} aria-hidden="true" />}</span>
                      </label>
                    ))}
                    <label className={cn('col-span-2 flex min-h-10 cursor-pointer items-center rounded-lg border px-3 py-2.5 text-left transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus sm:col-span-1', isOther ? 'border-action bg-action text-on-action' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2')}>
                      <input type="radio" name="access-type" value="other" checked={isOther} onChange={() => setAccessType(otherTypes[0]?.id ?? 'staff')} className="sr-only" />
                      <span className="flex w-full items-center justify-between gap-1 text-ui font-semibold">Other role{isOther && <Check size={15} aria-hidden="true" />}</span>
                    </label>
                  </div>
                  {isOther && (
                    <select value={accessType} onChange={(event) => setAccessType(event.target.value)} className="field mt-2" aria-label="Choose the role">
                      {otherTypes.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
                    </select>
                  )}
                  {chosen && <p className="mt-2 text-label leading-relaxed text-ink-2"><span className="font-semibold text-ink">{chosen.label}:</span> {chosen.description}</p>}
                </fieldset>

                <fieldset>
                  <legend className={labelClass}>Projects they can see</legend>
                  {projects.length > 1 && (
                    <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface-2 px-3 py-2 text-ui font-semibold text-ink">
                      <Checkbox checked={allProjects} onCheckedChange={(value) => setAllProjects(value === true)} />
                      <span className="flex-1">All projects <span className="font-normal text-ink-3">(including any added later)</span></span>
                    </label>
                  )}
                  {!allProjects && (
                    <div className={cn('grid gap-2 sm:grid-cols-2', projects.length > 1 && 'mt-2')}>
                      {projects.map((project) => {
                        const checked = selectedProjects.includes(project.id)
                        return (
                          <label key={project.id} className={cn('flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-ui transition-colors', checked ? 'border-action bg-info-soft text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong')}>
                            <Checkbox checked={checked} onCheckedChange={() => toggleProject(project.id)} />
                            <span className="min-w-0 flex-1 truncate font-semibold">{project.name}</span>
                          </label>
                        )
                      })}
                    </div>
                  )}
                </fieldset>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className={labelClass}>Code works for</span>
                    <select value={days} onChange={(event) => setDays(Number(event.target.value))} className="field">
                      {EXPIRY_CHOICES.map((value) => <option key={value} value={value}>{value === 1 ? '1 day' : `${value} days`}{value === 7 ? ' (usual)' : ''}</option>)}
                    </select>
                  </label>
                  <div>
                    <span className={labelClass}>Send by email</span>
                    {emailReady ? (
                      <label className={cn('flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface-2 px-3 text-ui font-semibold', personEmail.trim() ? 'text-ink' : 'cursor-not-allowed text-ink-3')}>
                        <Checkbox checked={sendEmail && Boolean(personEmail.trim())} disabled={!personEmail.trim()} onCheckedChange={(value) => setSendEmail(value === true)} />
                        {personEmail.trim() ? 'Email the code to this person' : 'Add an email above first'}
                      </label>
                    ) : (
                      <p className="flex min-h-10 items-center rounded-lg border border-dashed border-line-strong px-3 py-2 text-label leading-snug text-ink-2">Email is not set up. You can copy the code and share it by phone or WhatsApp.</p>
                    )}
                  </div>
                </div>
              </DialogBody>
              <DialogFooter>
                <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
                <Button type="submit" variant="primary" loading={saving} icon={<Ticket size={15} />}>Create code</Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------- Panel ----------

export function AccessCodesPanel({ projects }: { projects: ProjectSummary[] }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [copied, copy] = useCopyToClipboard()
  const [filter, setFilter] = useState<'waiting' | 'all'>('waiting')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<AccessCode | null>(null)
  const codesQuery = useQuery({ queryKey: ['access-codes'], queryFn: ({ signal }) => getAccessCodes(signal), staleTime: 15_000 })
  const codes = useMemo(() => codesQuery.data?.codes ?? [], [codesQuery.data])
  const email = codesQuery.data?.email
  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])
  const waiting = codes.filter((code) => code.status === 'waiting')
  const shown = filter === 'waiting' ? waiting : codes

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
    if (await copy(text, label)) toast.success(what === 'code' ? 'Code copied' : 'Message copied', what === 'code' ? undefined : 'Paste it into WhatsApp or a text message.')
    else toast.error('Could not copy', 'Select the text and copy it by hand.')
  }

  return (
    <section className="surface overflow-hidden" aria-labelledby="access-codes-title">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-4 py-4 sm:px-5">
        <div className="min-w-0 max-w-[70ch]">
          <h2 id="access-codes-title" className="font-display text-title font-semibold text-ink">Access codes</h2>
          <p className="mt-1 text-ui leading-relaxed text-ink-2">Give each new person a one-time code. On the sign-in page they tap <span className="font-semibold text-ink">“First time here? Activate your account”</span>, enter the code and choose their own username and password.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" icon={<RefreshCw size={15} className={codesQuery.isFetching ? 'animate-spin' : ''} />} onClick={() => { void codesQuery.refetch() }}>Refresh</Button>
          <Button variant="primary" icon={<UserPlus size={15} />} onClick={() => setCreating(true)}>New access code</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft bg-surface-2 px-4 py-2.5 sm:px-5">
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          options={[{ value: 'waiting', label: `Waiting (${waiting.length})` }, { value: 'all', label: `All (${codes.length})` }]}
        />
        {email && (
          <span className="inline-flex items-center gap-1.5 text-label font-semibold text-ink">
            <SignMark tone={email.enabled ? 'success' : 'warning'} size={11} />
            {email.enabled ? `Email is set up${email.provider ? ` (${email.provider})` : ''}` : 'Email not set up: share codes by phone or WhatsApp'}
          </span>
        )}
      </div>

      {codesQuery.isError && <div className="p-4"><ErrorState message={(codesQuery.error as Error).message} onRetry={() => { void codesQuery.refetch() }} compact /></div>}
      {codesQuery.isLoading && (
        <div className="divide-y divide-line-soft">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4 px-4 py-3.5 sm:px-5"><Skeleton className="h-8 w-28" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-40" /><Skeleton className="h-2.5 w-56" /></div></div>
          ))}
        </div>
      )}

      {!codesQuery.isLoading && !codesQuery.isError && (shown.length === 0 ? (
        <EmptyState
          icon={<Ticket size={21} />}
          title={codes.length === 0 ? 'No access codes yet' : 'No codes waiting'}
          description={codes.length === 0 ? 'Create a code for each new staff member, contractor, store or security person.' : 'Every code has been used, has ended or was cancelled. Choose “All” to see them.'}
          action={<Button variant="secondary" icon={<Plus size={15} />} onClick={() => setCreating(true)}>New access code</Button>}
        />
      ) : (
        <ul className="divide-y divide-line-soft">
          {shown.map((code) => {
            const view = STATUS_VIEW[code.status]
            const live = code.status === 'waiting'
            return (
              <li key={code.id} className="grid gap-3 px-4 py-3.5 sm:px-5 md:grid-cols-[minmax(0,170px)_minmax(0,1fr)_auto] md:items-center">
                <div className="flex items-center gap-2">
                  <span className={cn('tabular font-display text-sub font-bold', live ? 'text-ink' : 'text-ink-3 line-through decoration-1')}>{code.code}</span>
                  {live && (
                    <button type="button" onClick={() => { void copyText(code.code, `code:${code.id}`, 'code') }} className="grid size-10 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink" aria-label={`Copy code ${code.code}`}>
                      {copied === `code:${code.id}` ? <Check size={15} className="text-success" /> : <Copy size={15} />}
                    </button>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-ui font-bold text-ink">{code.name}</span>
                    <Badge tone={view.tone}>{view.label}</Badge>
                    <Badge tone="neutral">{code.accessLabel}</Badge>
                  </div>
                  <div className="mt-0.5 text-label text-ink-2">
                    {[code.email || 'No email', projectText(code.projectIds, projectNames), expiryText(code), code.lastEmailedAt && live ? `Emailed ${formatRelative(code.lastEmailedAt)}` : ''].filter(Boolean).join('. ')}
                  </div>
                </div>
                {live && (
                  <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
                    <Button size="sm" variant="secondary" className="h-10" icon={copied === `msg:${code.id}` ? <Check size={15} /> : <Copy size={15} />} onClick={() => { void copyText(accessCodeMessage(code, projectNames), `msg:${code.id}`, 'message') }}>Copy message</Button>
                    {email?.enabled && code.email && (
                      <Button size="sm" variant="secondary" className="h-10" loading={busyId === code.id} icon={code.lastEmailedAt ? <Send size={15} /> : <Mail size={15} />} onClick={() => { void sendEmail(code) }}>{code.lastEmailedAt ? 'Email again' : 'Email code'}</Button>
                    )}
                    <Button size="sm" variant="ghost" className="h-10" icon={<Ban size={15} />} onClick={() => setRevoking(code)}>Cancel code</Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ))}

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
            <DialogDescription>{revoking ? `${revoking.name} will not be able to use ${revoking.code}. You can create a new code later.` : ''}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevoking(null)} disabled={Boolean(busyId)}>Keep it</Button>
            <Button variant="danger" loading={Boolean(busyId)} icon={<Ban size={15} />} onClick={() => { void confirmRevoke() }}>Cancel code</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
