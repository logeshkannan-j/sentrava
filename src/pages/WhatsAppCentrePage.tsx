import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, ChevronDown, FileText, Loader2, MessageCircle, Phone, RefreshCw, Search, Send, Wrench } from 'lucide-react'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getRecords, getWhatsAppHealth, getWhatsAppStatus, sendWhatsApp } from '../lib/api'
import { useCopyToClipboard, useDebounced } from '../lib/hooks'
import { getNav, navKeyForRecord } from '../lib/navigation'
import { registerDefinition } from '../lib/registers'
import type { RecordRow, WhatsAppHealth, WhatsAppMessage, WhatsAppSendResponse, WhatsAppStatus } from '../lib/types'
import { cn, formatDate, formatDateTime, formatRelative, statusTone } from '../lib/utils'
import { Badge, Button, PageHeader, ProgressBar, SignMark } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { SegmentedControl } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'

const DEFAULT_INTRO = 'Safety notification'

const ENV_SAMPLE = [
  'WHATSAPP_ACCESS_TOKEN=<Meta permanent access token>',
  'WHATSAPP_PHONE_NUMBER_ID=<WhatsApp Business phone number ID>',
  'WHATSAPP_VERIFY_TOKEN=<random verify token shared with Meta>',
  'WHATSAPP_APP_SECRET=<Meta app secret used to sign webhook events>',
  'WHATSAPP_GRAPH_VERSION=v21.0',
  'WHATSAPP_AUTHORIZED_USERS={"919876543210":{"role":"safety_officer","projects":["<project code>"],"name":"Meera S."}}',
].join('\n')

interface HelpExample { title: string; example: string; note: string }

/** Rule-based replies (no AI model): staff use a few fixed message formats. */
function ruleExamples(projectCode: string | null): HelpExample[] {
  return [
    { title: 'Ask about a register', example: 'Show observation register', note: 'The reply lists records this person’s role is allowed to see. A short follow-up such as “How many are closed?” stays on the same register.' },
    { title: 'Report something', example: 'create observation: Guardrail missing | description=East edge, level 4 | priority=High', note: 'The record is saved if their role may create it and all required details are given. The reply includes the new record’s number.' },
    ...(projectCode ? [{ title: 'Change project', example: `project ${projectCode}`, note: 'Only projects given to that person work.' }] : []),
  ]
}

/** AI replies: staff write normally, in English, Tamil or Tanglish. */
function agentExamples(projectName: string | null): HelpExample[] {
  return [
    { title: 'Just ask', example: 'Any permits expiring today?', note: 'Biggie checks the live records this person is allowed to see and answers in their language (English, Tamil or Tanglish). It remembers the chat for 12 hours.' },
    { title: 'Report what happened', example: 'Guardrail missing near the Deck 4 stairs, looks high risk', note: 'Biggie writes the record and sends it back to check. Nothing is saved until they reply YES. NO cancels.' },
    { title: 'Move work forward', example: 'Close my guardrail observation from this morning', note: 'Status changes their role allows are made only after they reply YES. Steps that need checklist proof stay in the app.' },
    { title: 'Change project or start over', example: projectName ? `Switch to ${projectName}, or reset` : 'reset', note: '“reset” clears the chat memory and any draft waiting for YES.' },
  ]
}

function phoneLabel(phone: string) {
  return phone ? `+${phone.replace(/^\+/, '')}` : 'Unknown number'
}

function statusWord(status: string) {
  const words: Record<string, string> = { sent: 'Sent', failed: 'Not sent', received: 'Received', delivered: 'Delivered', read: 'Read', replied: 'Replied', pending: 'Sending' }
  const key = status.toLowerCase()
  return words[key] ?? (key ? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ') : '—')
}

/** Failed sends are logged as "<error> — <message>": give the reason in plain words. */
function splitFailure(detail: string): { reason: string; body: string } {
  const at = detail.indexOf(' — ')
  const rawReason = at >= 0 ? detail.slice(0, at) : detail
  const body = at >= 0 ? detail.slice(at + 3) : ''
  const reason = /auth|token|expired|session/i.test(rawReason)
    ? 'WhatsApp access has expired'
    : /not configured|503/i.test(rawReason)
      ? 'WhatsApp is not set up'
      : rawReason
  return { reason, body }
}

function recordIcon(record: Pick<RecordRow, 'type' | 'module'>) {
  const key = navKeyForRecord(record)
  return key === 'dashboard' ? FileText : getNav(key).icon
}

type ConnectionTone = 'success' | 'critical' | 'warning' | 'neutral'
interface Connection { tone: ConnectionTone; badge: string; title: string; text: string }

/** Connection state for people on site, from the live check with Meta (not just "settings are filled in"). */
function connectionOf(status: WhatsAppStatus, health: WhatsAppHealth | undefined, checking: boolean, agentOn: boolean): Connection {
  const notSetUp: Connection = {
    tone: 'neutral', badge: 'Not set up', title: 'WhatsApp is not set up yet',
    text: 'Messages can’t be sent or received until IT adds the WhatsApp account details to the settings file. The steps are under “For your IT person” at the bottom of this page.',
  }
  if (!status.configured) return notSetUp
  if (!health) {
    return checking
      ? { tone: 'neutral', badge: 'Checking', title: 'Checking the WhatsApp connection', text: 'This takes a few seconds.' }
      : { tone: 'warning', badge: 'Needs attention', title: 'Couldn’t check the WhatsApp connection', text: 'The connection check did not answer. Try again in a minute.' }
  }
  const { meta } = health
  if (meta.state === 'ok') {
    const from = meta.number ? `Sending as ${meta.number}${meta.name ? ` (${meta.name})` : ''}. ` : ''
    return { tone: 'success', badge: 'Connected', title: 'WhatsApp is connected', text: `${from}Messages from staff arrive here and get ${agentOn ? 'an answer from Biggie' : 'an automatic reply'}.` }
  }
  if (meta.state === 'token_invalid') {
    return { tone: 'critical', badge: 'Not working', title: 'Not working: the WhatsApp access has expired', text: 'Create a new access token in Meta and put it in the settings file. Until then, messages can’t be sent or received.' }
  }
  if (meta.state === 'unconfigured') return notSetUp
  return { tone: 'warning', badge: 'Needs attention', title: 'Couldn’t reach WhatsApp just now', text: 'WhatsApp (Meta) did not answer the connection check. It may still be working. Check again in a few minutes.' }
}

function MessageRow({ message, actorLabel, projectLabel, onOpenRecord }: { message: WhatsAppMessage; actorLabel: string | null; projectLabel: string | null; onOpenRecord: (record: { id: string }) => void }) {
  const [expanded, setExpanded] = useState(false)
  const inbound = message.direction === 'inbound'
  const failed = message.status === 'failed'
  const tone = failed ? 'critical' : inbound ? 'info' : message.status === 'sent' ? 'success' : 'neutral'
  const failure = failed ? splitFailure(message.detail) : null
  const text = failure ? failure.body : message.detail
  const long = text.length > 180
  return (
    <li className="px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="shrink-0 text-ink-3" aria-hidden="true">{inbound ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}</span>
        <span className="text-ui font-bold text-ink">{inbound ? 'From' : 'To'} {phoneLabel(message.phone)}</span>
        <Badge tone={tone}>{statusWord(message.status)}</Badge>
        {actorLabel && <span className="truncate text-label text-ink-2">{inbound ? 'linked to' : 'by'} <span className="font-semibold text-ink">{actorLabel}</span></span>}
        {projectLabel && <span className="truncate text-label text-ink-2">{projectLabel}</span>}
        <span className="ml-auto shrink-0 text-label text-ink-2" title={formatDateTime(message.createdAt)}>{formatRelative(message.createdAt)}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-start gap-2 sm:pl-6">
        <div className="min-w-0 flex-1 basis-full sm:basis-0">
          {failure && <p className="mb-1 text-label font-semibold text-ink">Reason: {failure.reason}</p>}
          {(text || !failure) && <p className={cn('whitespace-pre-wrap break-words rounded-md bg-surface-2 px-2.5 py-1.5 text-ui leading-relaxed text-ink', !expanded && 'line-clamp-2')}>{text || '—'}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {long && <button type="button" onClick={() => setExpanded((current) => !current)} className="h-10 rounded-md px-2 text-label font-semibold text-ink-2 hover:bg-surface-3 hover:text-ink">{expanded ? 'Less' : 'More'}</button>}
          {message.recordId && <button type="button" onClick={() => onOpenRecord({ id: message.recordId as string })} className="inline-flex h-10 items-center gap-1 rounded-md px-2 text-label font-semibold text-action hover:bg-info-soft">Open record</button>}
        </div>
      </div>
    </li>
  )
}

function TechRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-line-soft py-1.5 last:border-b-0">
      <dt className="text-label text-ink-2">{label}</dt>
      <dd className="min-w-0 break-all text-right text-label font-semibold text-ink">{children}</dd>
    </div>
  )
}

/** Setup details for whoever looks after the server: hidden by default so site staff see plain words only. */
function TechnicalDetails({ status, health, copied, onCopy }: { status: WhatsAppStatus; health?: WhatsAppHealth; copied: string | null; onCopy: (text: string, key: string, done: string) => void }) {
  const meta = health?.meta
  const publicUrl = status.publicWebhookUrl ?? health?.publicWebhookUrl ?? null
  const deliveringHere = Boolean(meta?.state === 'ok' && publicUrl && meta.deliveringTo === publicUrl)
  const copyButton = (text: string, key: string, done: string) => (
    <button type="button" onClick={() => onCopy(text, key, done)} className="h-10 rounded-md px-2 text-label font-semibold text-action hover:bg-info-soft">{copied === key ? 'Copied' : 'Copy'}</button>
  )
  return (
    <details className="surface group overflow-hidden">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2.5 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <Wrench size={16} className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1">
          <span className="block text-body font-bold text-ink">For your IT person</span>
          <span className="block text-label text-ink-2">Connection settings, webhook and AI model. Site staff don’t need this.</span>
        </span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4 border-t border-line-soft p-4 sm:p-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div>
            <h3 className="mb-1.5 text-ui font-semibold text-ink">Set-up steps</h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-label leading-relaxed text-ink-2">
              <li>Create a WhatsApp Business app in Meta and note its access token and phone number ID.</li>
              <li>Copy the settings file example below into the server’s settings file and fill in your values.</li>
              <li>Restart the server, then give Meta the webhook link shown under Webhook.</li>
              <li>Add each staff member’s WhatsApp number to their account under Users &amp; Access.</li>
            </ol>
          </div>
          <div>
            <h3 className="mb-1.5 text-ui font-semibold text-ink">Meta connection check</h3>
            <dl className="rounded-md bg-surface-2 px-3 py-1">
              <TechRow label="Result">{meta ? meta.state : 'not checked'}</TechRow>
              {meta?.number && <TechRow label="Sending number">{meta.number}{meta.name ? ` (${meta.name})` : ''}</TechRow>}
              {meta?.checkedAt && <TechRow label="Checked">{formatDateTime(meta.checkedAt)}</TechRow>}
              {meta?.deliveringTo && <TechRow label="Meta delivers to">{meta.deliveringTo}</TechRow>}
            </dl>
            {meta?.message && <p className="mt-2 whitespace-pre-wrap break-words rounded-md bg-critical-soft px-2.5 py-1.5 text-label leading-relaxed text-ink">{meta.message}</p>}
            <ul className="mt-2 space-y-1.5 text-label leading-relaxed text-ink-2">
              {meta?.state === 'token_invalid' && <li>Create a never-expiring <b>System User</b> token (in Meta Business Settings, under Users, then System users), set it as WHATSAPP_ACCESS_TOKEN in .env and restart the server.</li>}
              {meta?.testNumber && <li>This is Meta’s free test number: it only talks to up to 5 phone numbers verified in Meta → WhatsApp → API Setup.</li>}
              {meta?.state === 'ok' && (
                <li>
                  {deliveringHere
                    ? 'Meta delivers incoming messages to this server’s current link (updated automatically on every start).'
                    : meta.deliveringTo
                      ? `Meta delivers to a different link than this server’s current one.${publicUrl ? ' Restart npm run dev:full to update it.' : ''}`
                      : 'Meta has no callback URL yet. Do the one-time webhook setup in the Meta app (WhatsApp → Configuration).'}
                </li>
              )}
            </ul>
          </div>
          <div>
            <h3 className="mb-1.5 text-ui font-semibold text-ink">Settings</h3>
            <dl className="rounded-md bg-surface-2 px-3 py-1">
              <TechRow label="Mode">{status.mode}</TechRow>
              <TechRow label="Graph API version">{status.graphVersion}</TechRow>
              <TechRow label="Phone number ID">{status.phoneNumberId ?? 'not set'}</TechRow>
              <TechRow label="API base URL">{status.apiBaseUrl}</TechRow>
              <TechRow label="WHATSAPP_VERIFY_TOKEN">{status.webhookVerifyTokenSet ? 'set' : 'missing'}</TechRow>
              <TechRow label="WHATSAPP_APP_SECRET">{status.appSecretSet ? 'set' : 'missing (recommended)'}</TechRow>
              <TechRow label="Numbers in WHATSAPP_AUTHORIZED_USERS">{status.authorizedSenders}</TechRow>
              <TechRow label="Users with a phone number">{status.registeredPhoneUsers}</TechRow>
              {status.agent && <TechRow label="AI replies">{status.agent.label}{status.agent.fallback.length ? `, fallback ${status.agent.fallback.join(', ')}` : ''}</TechRow>}
              {status.missing.length > 0 && <TechRow label="Missing">{status.missing.join(', ')}</TechRow>}
            </dl>
          </div>
        </div>
        <div className="space-y-4">
          <div>
            <h3 className="mb-1.5 text-ui font-semibold text-ink">Webhook</h3>
            <div className="rounded-md bg-surface-2 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-label text-ink-2">Path</span>
                {copyButton(status.webhookPath, 'path', 'Webhook path copied')}
              </div>
              <div className="mt-0.5 break-all text-label font-semibold text-ink">{status.webhookPath}</div>
              {publicUrl && (
                <>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-label text-ink-2">Public callback URL</span>
                    {copyButton(publicUrl, 'public', 'Callback URL copied')}
                  </div>
                  <div className="mt-0.5 break-all text-label font-semibold text-ink">{publicUrl}</div>
                </>
              )}
              <p className="mt-2 text-label leading-relaxed text-ink-2">
                GET verifies Meta’s subscribe challenge against WHATSAPP_VERIFY_TOKEN. POST checks the X-Hub-Signature-256 HMAC with WHATSAPP_APP_SECRET before processing.
                {status.webhookPort
                  ? ` A webhook-only listener runs on port ${status.webhookPort}${publicUrl ? '; the free Cloudflare quick tunnel exposes only that port, changes on every npm run dev:full restart and is passed to Meta automatically.' : '. Set WHATSAPP_TUNNEL=cloudflared and start npm run dev:full for a free public HTTPS link.'}`
                  : ' Set WHATSAPP_WEBHOOK_PORT and WHATSAPP_TUNNEL=cloudflared, then start npm run dev:full for a free public HTTPS link that exposes only the webhook.'}
              </p>
            </div>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h3 className="text-ui font-semibold text-ink">Settings file example (.env)</h3>
              {copyButton(ENV_SAMPLE, 'env', 'Example settings copied')}
            </div>
            <pre className="muted-scroll overflow-x-auto rounded-md border border-line bg-surface-2 px-3 py-2.5 font-mono text-label leading-relaxed text-ink">{ENV_SAMPLE}</pre>
            <p className="mt-2 text-label leading-relaxed text-ink-2">Optional: WHATSAPP_API_BASE_URL points at a mock or proxy; WHATSAPP_GRAPH_VERSION overrides v21.0. Restart the server after changing the file. Staff can also be linked by adding a phone number to their account under Users &amp; Access.</p>
          </div>
        </div>
      </div>
    </details>
  )
}

export function WhatsAppCentrePage() {
  const { projectId, projects, context, openRecord, navigate } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [copied, copy] = useCopyToClipboard()

  const statusQuery = useQuery({
    queryKey: ['whatsapp-status', projectId],
    queryFn: ({ signal }) => getWhatsAppStatus(signal),
    staleTime: 10_000,
    refetchInterval: 30_000,
  })
  const status = statusQuery.data
  const messages = useMemo(() => status?.messages ?? [], [status])

  const healthQuery = useQuery({
    queryKey: ['whatsapp-health'],
    queryFn: ({ signal }) => getWhatsAppHealth(signal),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  })
  const health = healthQuery.data
  const [healthRefreshing, setHealthRefreshing] = useState(false)
  const refreshHealth = async () => {
    setHealthRefreshing(true)
    try {
      queryClient.setQueryData(['whatsapp-health'], await getWhatsAppHealth(undefined, true))
    } catch {
      toast.error('Could not check WhatsApp right now')
    } finally {
      setHealthRefreshing(false)
    }
  }

  // Composer state
  const [mode, setMode] = useState<'record' | 'custom'>('record')
  const [to, setTo] = useState('')
  const [recordQuery, setRecordQuery] = useState('')
  const debouncedRecordQuery = useDebounced(recordQuery.trim(), 220)
  const [selectedRecord, setSelectedRecord] = useState<RecordRow | null>(null)
  const [intro, setIntro] = useState(DEFAULT_INTRO)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [lastSent, setLastSent] = useState<WhatsAppSendResponse | null>(null)

  // Log filter state
  const [logFilter, setLogFilter] = useState<'all' | 'inbound' | 'outbound' | 'failed'>('all')

  const recordsQuery = useQuery({
    queryKey: ['wa-share-records', projectId, debouncedRecordQuery],
    queryFn: ({ signal }) => getRecords({ q: debouncedRecordQuery, limit: 12 }, signal),
    enabled: mode === 'record' && !selectedRecord,
    staleTime: 10_000,
  })
  const shareRecords = recordsQuery.data?.records ?? []
  const selectedDefinition = selectedRecord ? registerDefinition(selectedRecord.type) : null

  const counts = useMemo(() => ({
    sent: messages.filter((item) => item.direction === 'outbound' && item.status === 'sent').length,
    failed: messages.filter((item) => item.direction === 'outbound' && item.status === 'failed').length,
    inbound: messages.filter((item) => item.direction === 'inbound').length,
  }), [messages])

  const filteredMessages = useMemo(() => messages.filter((item) => {
    if (logFilter === 'inbound') return item.direction === 'inbound'
    if (logFilter === 'outbound') return item.direction === 'outbound'
    if (logFilter === 'failed') return item.status === 'failed'
    return true
  }), [messages, logFilter])

  const currentProject = projects.find((project) => project.id === projectId) ?? (projects.length === 1 ? projects[0] : undefined)
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? null
  const actorName = (actorId: string) => {
    if (!actorId) return null
    if (actorId === context?.actorId) return 'you'
    return actorId === 'local-developer' ? 'the local test account' : actorId
  }

  const refresh = () => {
    void statusQuery.refetch()
    void queryClient.invalidateQueries({ queryKey: ['wa-share-records'] })
  }

  const copyText = (text: string, key: string, done: string) => {
    void copy(text, key).then((ok) => { if (ok) toast.success(done) })
  }

  const configured = Boolean(status?.configured)
  const canSend = status?.canSend !== false
  const agent = status?.agent
  const agentOn = Boolean(agent?.enabled)
  const connection = status ? connectionOf(status, health, healthQuery.isLoading || healthRefreshing, agentOn) : null
    const examples = agentOn ? agentExamples(currentProject?.name ?? null) : ruleExamples(currentProject?.id ?? null)
  const linkedPhones = (status?.registeredPhoneUsers ?? 0) + (status?.authorizedSenders ?? 0)
  const freeTier = health?.freeTier
  const freePercent = freeTier ? Math.min(100, Math.round((freeTier.used / Math.max(1, freeTier.limit)) * 100)) : 0
  const nearLimit = freeTier ? freeTier.used >= freeTier.limit * 0.9 : false
  const tokenExpired = health?.meta.state === 'token_invalid'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSendError(null)
    setLastSent(null)
    const digits = to.replace(/\D/g, '')
    if (digits.length < 8 || digits.length > 15) { setSendError('Enter a WhatsApp number with the country code, for example +91 98765 43210.'); return }
    if (mode === 'record' && !selectedRecord) { setSendError('Search for a record and choose it.'); return }
    if (mode === 'custom' && !message.trim()) { setSendError('Write the message first.'); return }
    if (mode === 'custom' && message.length > 4096) { setSendError('The message is too long. Keep it under 4,096 characters.'); return }
    setSending(true)
    try {
      const result = mode === 'record' && selectedRecord
        ? await sendWhatsApp({ to, recordId: selectedRecord.id, intro: intro.trim() || DEFAULT_INTRO })
        : await sendWhatsApp({ to, message: message.trim() })
      setLastSent(result)
      toast.success('Message sent to WhatsApp', `${phoneLabel(result.to)}${result.recordId ? ', with record details' : ''}`)
      if (mode === 'custom') setMessage('')
    } catch (caught) {
      setSendError(caught instanceof Error ? caught.message : 'The message could not be sent.')
    } finally {
      setSending(false)
      void queryClient.invalidateQueries({ queryKey: ['whatsapp-status'] })
      void queryClient.invalidateQueries({ queryKey: ['audit'] })
      void queryClient.invalidateQueries({ queryKey: ['department-summary'] })
    }
  }

  const sendErrorHint = sendError
    ? sendError.toLowerCase().includes('not configured')
      ? ' WhatsApp is not set up yet. Ask IT to finish the setup.'
      : tokenExpired || /auth|token/i.test(sendError)
        ? ' The WhatsApp access has expired. Ask IT to create a new access token in Meta and put it in the settings file.'
        : ''
    : ''

  return (
    <div className="space-y-6">
      <PageHeader
        title="WhatsApp centre"
        description="Send record alerts to staff on WhatsApp, and let linked staff ask Biggie about site records or report issues from their phone."
        actions={
          <Button variant="secondary" icon={<RefreshCw size={15} className={statusQuery.isFetching ? 'animate-spin' : ''} />} onClick={refresh}>Refresh</Button>
        }
      />

      {statusQuery.isError && <ErrorState message={(statusQuery.error as Error).message} onRetry={refresh} />}

      {statusQuery.isLoading && (
        <div className="surface space-y-3 p-5"><Skeleton className="h-5 w-56" /><Skeleton className="h-3 w-full max-w-xl" /><Skeleton className="h-3 w-2/3" /></div>
      )}

      {status && connection && (
        <>
          {/* Connection status, from the live check with Meta */}
          <section className="surface p-4 sm:p-5" role={connection.tone === 'critical' ? 'alert' : 'status'}>
            <div className="flex flex-wrap items-start gap-3">
              {connection.badge === 'Checking' ? <Loader2 size={20} className="mt-1 animate-spin text-ink-3" aria-hidden="true" /> : <SignMark tone={connection.tone} size={20} className="mt-1" />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-title font-semibold text-ink">{connection.title}</h2>
                </div>
                <p className="mt-1 max-w-[70ch] text-body leading-relaxed text-ink-2">{connection.text}</p>
                <p className="mt-2 text-label text-ink-2">
                  {agent ? (agentOn ? 'Biggie replies are on. ' : 'Basic automatic replies. ') : ''}
                  {linkedPhones} staff phone{linkedPhones === 1 ? '' : 's'} linked.
                  {freeTier ? ` ${freeTier.remaining.toLocaleString('en-IN')} free replies left this month.` : ''}
                  {status.pendingReplies ? ` Replying to ${status.pendingReplies} now.` : ''}
                </p>
              </div>
              {configured && (
                <Button variant="secondary" className="w-full sm:w-auto" icon={<RefreshCw size={15} className={healthRefreshing ? 'animate-spin' : undefined} />} onClick={() => void refreshHealth()} disabled={healthRefreshing}>
                  Check again
                </Button>
              )}
            </div>
          </section>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Composer */}
            <section className="surface overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
                <h2 className="font-display text-title font-semibold text-ink">Send a WhatsApp message</h2>
                <Badge tone={connection.tone}>{connection.badge}</Badge>
              </div>

              {!canSend ? (
                <div className="p-4 sm:p-5">
                  <InlineAlert tone="warning" title="Your role can’t send WhatsApp messages">You can see the messages you sent or received in the log below. Ask a supervisor or safety officer to send one.</InlineAlert>
                </div>
              ) : (
                <form onSubmit={submit} className="space-y-4 p-4 sm:p-5" noValidate>
                  {(connection.tone === 'critical' || !configured) && (
                    <InlineAlert tone={connection.tone === 'critical' ? 'critical' : 'warning'} title={connection.tone === 'critical' ? 'Messages will not be delivered' : 'WhatsApp is not set up yet'}>
                      {connection.tone === 'critical' ? 'WhatsApp is disconnected, so anything you send now will fail. It will be kept in the log as not sent.' : 'Anything you send now will fail and be kept in the log as not sent.'}
                    </InlineAlert>
                  )}
                  <SegmentedControl
                    value={mode}
                    onChange={(value) => { setMode(value); setSendError(null) }}
                    options={[{ value: 'record', label: 'Share a record', icon: <FileText size={15} /> }, { value: 'custom', label: 'Write a message', icon: <MessageCircle size={15} /> }]}
                  />

                  <label className="block">
                    <span className="label">WhatsApp number</span>
                    <span className="relative block">
                      <Phone size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                      <input value={to} onChange={(event) => setTo(event.target.value)} className="field pl-9" placeholder="+91 98765 43210" inputMode="tel" autoComplete="off" aria-label="WhatsApp number" />
                    </span>
                    <span className="mt-1.5 block text-label leading-relaxed text-ink-2">Include the country code (+91 for India). Spaces don’t matter.</span>
                  </label>

                  {mode === 'record' ? (
                    <div className="space-y-3">
                      <div>
                        <span className="label">Record to share</span>
                        {selectedRecord ? (
                          <div className="rounded-lg border border-action bg-info-soft p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge tone={statusTone(selectedRecord.status)}>{selectedRecord.status}</Badge>
                                  {selectedRecord.priority && <Badge tone="neutral">{selectedRecord.priority}</Badge>}
                                  <span className="tabular text-label font-semibold text-ink-2">{selectedRecord.code}</span>
                                </div>
                                <div className="mt-1 text-body font-bold text-ink">{selectedRecord.name}</div>
                                <div className="mt-0.5 text-label text-ink-2">{selectedDefinition?.label ?? selectedRecord.type}. {selectedDefinition?.dateLabel ?? 'Due date'} {formatDate(selectedRecord.date)}. {selectedDefinition?.ownerLabel ?? 'Owner'}: {selectedRecord.owner}</div>
                              </div>
                              <Button variant="secondary" onClick={() => { setSelectedRecord(null); setSendError(null) }}>Choose another</Button>
                            </div>
                            <p className="mt-2 text-label leading-relaxed text-ink-2">The message is built from the record as it is when you send: type, title, status, date, owner and key details.</p>
                          </div>
                        ) : (
                          <>
                            <div className="relative">
                              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                              <input value={recordQuery} onChange={(event) => setRecordQuery(event.target.value)} className="field pl-9" placeholder="Search by title, number or owner" aria-label="Search records to share" autoComplete="off" />
                              {recordsQuery.isFetching && <Loader2 size={15} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-ink-3" />}
                            </div>
                            <div className="muted-scroll mt-2 max-h-[228px] space-y-1 overflow-y-auto pr-1">
                              {recordsQuery.isLoading && Array.from({ length: 4 }).map((_, index) => <div key={index} className="rounded-lg border border-line-soft p-2.5"><Skeleton className="h-3 w-2/3" /><Skeleton className="mt-1.5 h-2.5 w-1/3" /></div>)}
                              {recordsQuery.isError && <p className="rounded-lg bg-critical-soft px-3 py-2 text-ui text-ink">{(recordsQuery.error as Error).message}</p>}
                              {!recordsQuery.isLoading && !recordsQuery.isError && shareRecords.length === 0 && (
                                <p className="rounded-lg bg-surface-2 px-3 py-4 text-center text-ui leading-relaxed text-ink-2">
                                  {projectId === 'all' ? 'Choose a project in the top bar to search its records.' : 'No records match this search.'}
                                </p>
                              )}
                              {shareRecords.map((record) => {
                                const Icon = recordIcon(record)
                                const label = registerDefinition(record.type)?.label ?? record.module
                                return (
                                  <button
                                    key={record.id}
                                    type="button"
                                    onClick={() => { setSelectedRecord(record); setSendError(null) }}
                                    className="flex min-h-12 w-full items-center gap-2.5 rounded-lg border border-line-soft bg-surface px-2.5 py-2 text-left transition-colors hover:border-line-strong hover:bg-surface-2"
                                  >
                                    <span className="shrink-0 text-ink-3" title={label} aria-hidden="true"><Icon size={16} /></span>
                                    <span className="min-w-0 flex-1">
                                      <span className="block truncate text-ui font-bold text-ink">{record.name}</span>
                                      <span className="mt-0.5 block truncate text-label text-ink-2">{label}, {formatDate(record.date)}, <span className="tabular">{record.code}</span></span>
                                    </span>
                                    <Badge tone={statusTone(record.status)}>{record.status}</Badge>
                                  </button>
                                )
                              })}
                            </div>
                          </>
                        )}
                      </div>
                      <label className="block">
                        <span className="label">Message heading</span>
                        <input value={intro} onChange={(event) => setIntro(event.target.value)} maxLength={80} className="field" placeholder={DEFAULT_INTRO} aria-label="Message heading" />
                        <span className="mt-1.5 block text-label text-ink-2">Shown in bold at the top, for example “Observation alert” or “Permit expiring today”.</span>
                      </label>
                    </div>
                  ) : (
                    <label className="block">
                      <span className="label flex items-center justify-between gap-2"><span>Message</span><span className="tabular font-medium text-ink-2">{message.length} / 4096</span></span>
                      <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={5} maxLength={4096} className="field resize-y leading-relaxed" placeholder="Write your message" aria-label="WhatsApp message" />
                      <span className="mt-1.5 block text-label leading-relaxed text-ink-2">Plain text only. The message is kept in the log below; it isn’t added to any register.</span>
                    </label>
                  )}

                  {sendError && (
                    <InlineAlert tone="critical" title="Message not sent">
                      {sendError}{sendErrorHint}
                    </InlineAlert>
                  )}

                  {lastSent && (
                    <div className="rounded-lg bg-success-soft p-3">
                      <div className="flex flex-wrap items-center gap-2 text-ui font-semibold text-ink" title={lastSent.messageId ?? undefined}><SignMark tone="success" size={12} /> Sent to {phoneLabel(lastSent.to)}</div>
                      <div className="mt-1 text-label text-ink-2">WhatsApp accepted it for delivery{lastSent.recordId ? ' with the record details' : ''}. This is what they will see:</div>
                      <pre className="muted-scroll mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface px-2.5 py-2 font-sans text-ui leading-relaxed text-ink-2">{lastSent.preview}</pre>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3.5">
                    <span className="text-label leading-relaxed text-ink-2">Every message is kept in the log below with its result.</span>
                    <Button type="submit" variant="primary" loading={sending} icon={<Send size={15} />}>{sending ? 'Sending' : 'Send message'}</Button>
                  </div>
                </form>
              )}
            </section>

            {/* Incoming: how staff use it */}
            <section className="surface overflow-hidden">
              <div className="border-b border-line-soft px-4 py-3 sm:px-5">
                <h2 className="font-display text-title font-semibold text-ink">How staff use it</h2>
              </div>
              <div className="space-y-4 p-4 sm:p-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <div className="text-meta font-semibold text-ink-3">Linked staff phones</div>
                    <div className="tabular mt-1 font-display text-d3 font-bold leading-none text-ink">{linkedPhones}</div>
                    <div className="mt-1 text-label leading-snug text-ink-2">
                      Only these numbers get answers.
                      {context?.canManageUsers ? <> <button type="button" onClick={() => navigate('users')} className="font-semibold text-action hover:underline">Add phones</button></> : null}
                    </div>
                  </div>
                  <div>
                    <div className="text-meta font-semibold text-ink-3">Free replies left</div>
                    <div className="tabular mt-1 font-display text-d3 font-bold leading-none text-ink">{freeTier ? freeTier.remaining.toLocaleString('en-IN') : '—'}</div>
                    {freeTier ? (
                      <>
                        <ProgressBar className="mt-2" value={freePercent} tone={nearLimit ? 'critical' : 'success'} label="Free replies used this month" />
                        <div className="mt-1 text-label leading-snug text-ink-2">of {freeTier.limit.toLocaleString('en-IN')} this month{nearLimit ? ', nearly used up' : ''}</div>
                      </>
                    ) : (
                      <div className="mt-1 text-label leading-snug text-ink-2">{healthQuery.isLoading ? 'Checking' : 'Not available'}</div>
                    )}
                  </div>
                </div>
                {freeTier && (
                  <p className="text-label leading-relaxed text-ink-2">Meta gives 1,000 free replies a month. With no payment card on the WhatsApp account, replies pause after that until {formatDate(freeTier.resetsOn)}, so you are never charged. Messages staff send in are always free.</p>
                )}

                <div>
                  <h3 className="mb-2 text-ui font-semibold text-ink">{agentOn ? 'Staff can write normally, for example:' : 'Messages staff can send:'}</h3>
                  <ul className="divide-y divide-line-soft border-y border-line-soft">
                    {examples.map((item) => (
                      <li key={item.title} className="py-3">
                        <div className="text-ui font-semibold text-ink">{item.title}</div>
                        <p className="mt-1 whitespace-pre-wrap break-words rounded-md bg-surface-2 px-2.5 py-1.5 text-ui leading-relaxed text-ink">“{item.example}”</p>
                        <p className="mt-1.5 text-label leading-relaxed text-ink-2">{item.note}</p>
                      </li>
                    ))}
                  </ul>
                </div>

                <InlineAlert tone="success" title="Safe by design">
                  Unknown numbers get no data. Each person only sees records their role and project allow. {agentOn ? 'Biggie can read and prepare drafts, but nothing is saved or changed until the person replies YES.' : 'Records are only created when the person’s role allows it.'}
                </InlineAlert>
              </div>
            </section>
          </div>

          {/* Message log */}
          <section className="surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-4 py-3 sm:px-5">
              <h2 className="font-display text-title font-semibold text-ink">WhatsApp messages</h2>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="success">{counts.sent} sent</Badge>
                <Badge tone={counts.failed ? 'critical' : 'neutral'}>{counts.failed} not sent</Badge>
                <Badge tone="gold">{counts.inbound} received</Badge>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
              <SegmentedControl
                value={logFilter}
                onChange={setLogFilter}
                options={(['all', 'inbound', 'outbound', 'failed'] as const).map((filter) => ({ value: filter, label: filter === 'all' ? `All ${messages.length}` : filter === 'failed' ? `Not sent ${counts.failed}` : filter === 'inbound' ? `Received ${counts.inbound}` : `Sent by us ${counts.sent + counts.failed}` }))}
                className="max-w-full flex-wrap"
              />
              {!context?.isAdmin && <span className="ml-auto text-label text-ink-2">Showing messages you sent or received</span>}
            </div>

            {messages.length === 0 ? (
              <EmptyState
                icon={<MessageCircle size={24} />}
                title="No WhatsApp messages yet"
                description={configured ? 'Send a message above, or message the WhatsApp number from a linked phone. Everything sent and received shows up here.' : 'Once WhatsApp is set up, messages you send and messages staff send in will show up here.'}
              />
            ) : filteredMessages.length === 0 ? (
              <EmptyState icon={<MessageCircle size={20} />} title="No messages in this view" description="Try another filter to see the rest of the log." className="py-7" />
            ) : (
              <ul className="divide-y divide-line-soft">
                {filteredMessages.map((item) => (
                  <MessageRow
                    key={item.waMessageId}
                    message={item}
                    actorLabel={actorName(item.actorId)}
                    projectLabel={projects.length > 1 ? projectName(item.projectId) : null}
                    onOpenRecord={openRecord}
                  />
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-4 py-2.5 text-label text-ink-3 sm:px-5">
              <span>Updates every 30 seconds.</span>
              <span>Showing {filteredMessages.length} of {messages.length} most recent</span>
            </div>
          </section>

          <TechnicalDetails status={status} health={health} copied={copied} onCopy={copyText} />
        </>
      )}
    </div>
  )
}
