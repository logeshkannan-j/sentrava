import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, CheckCircle2, ChevronDown, FileText, Info, Loader2, MessageCircle, Phone, RefreshCw,
  Search, Send, ShieldCheck, Sparkles, Users, Wrench, XCircle,
} from 'lucide-react'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getRecords, getWhatsAppHealth, getWhatsAppStatus, sendWhatsApp } from '../lib/api'
import { useCopyToClipboard, useDebounced } from '../lib/hooks'
import { getNav, navKeyForRecord } from '../lib/navigation'
import { registerDefinition } from '../lib/registers'
import type { RecordRow, WhatsAppHealth, WhatsAppMessage, WhatsAppSendResponse, WhatsAppStatus } from '../lib/types'
import { cn, formatDate, formatDateTime, formatRelative, statusTone } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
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
    { title: 'Change project or start over', example: projectName ? `Switch to ${projectName} · reset` : 'reset', note: '“reset” clears the chat memory and any draft waiting for YES.' },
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
    tone: 'warning', badge: 'Not set up', title: 'WhatsApp is not set up yet',
    text: 'Messages can’t be sent or received until IT adds the WhatsApp account details to the settings file. The steps are under “Technical details (for IT)” at the bottom of this page.',
  }
  if (!status.configured) return notSetUp
  if (!health) {
    return checking
      ? { tone: 'neutral', badge: 'Checking', title: 'Checking the WhatsApp connection…', text: 'This takes a few seconds.' }
      : { tone: 'warning', badge: 'Could not check', title: 'Couldn’t check the WhatsApp connection', text: 'The connection check did not answer. Try again in a minute.' }
  }
  const { meta } = health
  if (meta.state === 'ok') {
    const from = meta.number ? `Sending as ${meta.number}${meta.name ? ` (${meta.name})` : ''}. ` : ''
    return { tone: 'success', badge: 'Connected', title: 'WhatsApp is connected', text: `${from}Messages from staff arrive here and get ${agentOn ? 'an answer from Biggie' : 'an automatic reply'}.` }
  }
  if (meta.state === 'token_invalid') {
    return { tone: 'critical', badge: 'Disconnected', title: 'Disconnected: the WhatsApp access has expired', text: 'Create a new access token in Meta and put it in the settings file. Until then, messages can’t be sent or received.' }
  }
  if (meta.state === 'unconfigured') return notSetUp
  return { tone: 'warning', badge: 'Could not check', title: 'Couldn’t reach WhatsApp just now', text: 'WhatsApp (Meta) did not answer the connection check. It may still be working. Check again in a few minutes.' }
}

const connectionStyles: Record<ConnectionTone, { box: string; icon: string; badge: 'success' | 'critical' | 'warning' | 'neutral' }> = {
  success: { box: 'border-success/30 bg-[linear-gradient(120deg,var(--success-bg),transparent_60%)]', icon: 'border-success/30 bg-success-soft text-success', badge: 'success' },
  critical: { box: 'border-critical/35 bg-[linear-gradient(120deg,var(--critical-bg),transparent_60%)]', icon: 'border-critical/30 bg-critical-soft text-critical', badge: 'critical' },
  warning: { box: 'border-warning/35 bg-[linear-gradient(120deg,var(--warning-bg),transparent_60%)]', icon: 'border-warning/30 bg-warning-soft text-warning', badge: 'warning' },
  neutral: { box: 'border-line bg-surface', icon: 'border-line bg-surface-2 text-ink-3', badge: 'neutral' },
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
        <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg border', failed ? 'border-critical/25 bg-critical-soft text-critical' : inbound ? 'border-info/25 bg-info-soft text-info' : 'border-success/25 bg-success-soft text-success')} aria-hidden="true">
          {inbound ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />}
        </span>
        <span className="text-[12px] font-bold text-ink">{inbound ? 'From' : 'To'} {phoneLabel(message.phone)}</span>
        <Badge tone={tone}>{statusWord(message.status)}</Badge>
        {actorLabel && <span className="truncate text-[11px] text-ink-3">{inbound ? 'linked to' : 'by'} <span className="font-semibold text-ink-2">{actorLabel}</span></span>}
        {projectLabel && <span className="truncate text-[11px] text-ink-3">· {projectLabel}</span>}
        <span className="ml-auto shrink-0 text-[11px] text-ink-3" title={formatDateTime(message.createdAt)}>{formatRelative(message.createdAt)}</span>
      </div>
      <div className="mt-1.5 flex items-start gap-2 pl-9">
        <div className="min-w-0 flex-1">
          {failure && <p className="mb-1 text-[11.5px] font-semibold text-critical">Reason: {failure.reason}</p>}
          {(text || !failure) && <p className={cn('whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-surface-2/50 px-2.5 py-1.5 text-[12px] leading-relaxed text-ink-2', !expanded && 'line-clamp-2')}>{text || '—'}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {long && <button type="button" onClick={() => setExpanded((current) => !current)} className="rounded-md px-1.5 py-0.5 text-[11px] font-bold text-ink-3 hover:bg-surface-3 hover:text-ink">{expanded ? 'Less' : 'More'}</button>}
          {message.recordId && <button type="button" onClick={() => onOpenRecord({ id: message.recordId as string })} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-gold hover:bg-gold-soft">Open record <ArrowUpRight size={11} /></button>}
        </div>
      </div>
    </li>
  )
}

function TechRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-line-soft py-1.5 last:border-b-0">
      <dt className="text-[11px] text-ink-3">{label}</dt>
      <dd className="min-w-0 break-all text-right font-mono text-[11px] font-semibold text-ink-2">{children}</dd>
    </div>
  )
}

/** Setup details for whoever looks after the server: hidden by default so site staff see plain words only. */
function TechnicalDetails({ status, health, copied, onCopy }: { status: WhatsAppStatus; health?: WhatsAppHealth; copied: string | null; onCopy: (text: string, key: string, done: string) => void }) {
  const meta = health?.meta
  const publicUrl = status.publicWebhookUrl ?? health?.publicWebhookUrl ?? null
  const deliveringHere = Boolean(meta?.state === 'ok' && publicUrl && meta.deliveringTo === publicUrl)
  const copyButton = (text: string, key: string, done: string) => (
    <button type="button" onClick={() => onCopy(text, key, done)} className="rounded-md px-1.5 py-0.5 text-[11px] font-bold text-gold hover:bg-gold-soft">{copied === key ? 'Copied' : 'Copy'}</button>
  )
  return (
    <details className="surface group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-ink-2"><Wrench size={15} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold text-ink">Technical details (for IT)</span>
          <span className="block text-[11.5px] text-ink-3">Connection settings, webhook and AI model. Site staff don’t need this.</span>
        </span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4 border-t border-line-soft p-4 sm:p-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div>
            <div className="eyebrow mb-1.5">Meta connection check</div>
            <dl className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-1">
              <TechRow label="Result">{meta ? meta.state : 'not checked'}</TechRow>
              {meta?.number && <TechRow label="Sending number">{meta.number}{meta.name ? ` (${meta.name})` : ''}</TechRow>}
              {meta?.checkedAt && <TechRow label="Checked">{formatDateTime(meta.checkedAt)}</TechRow>}
              {meta?.deliveringTo && <TechRow label="Meta delivers to">{meta.deliveringTo}</TechRow>}
            </dl>
            {meta?.message && <p className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-critical/25 bg-critical-soft/50 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-ink-2">{meta.message}</p>}
            <ul className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-ink-2">
              {meta?.state === 'token_invalid' && <li>Create a never-expiring <b>System User</b> token (Meta Business Settings → Users → System users), set it as WHATSAPP_ACCESS_TOKEN in .env and restart the server.</li>}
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
            <div className="eyebrow mb-1.5">Settings</div>
            <dl className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-1">
              <TechRow label="Mode">{status.mode}</TechRow>
              <TechRow label="Graph API version">{status.graphVersion}</TechRow>
              <TechRow label="Phone number ID">{status.phoneNumberId ?? 'not set'}</TechRow>
              <TechRow label="API base URL">{status.apiBaseUrl}</TechRow>
              <TechRow label="WHATSAPP_VERIFY_TOKEN">{status.webhookVerifyTokenSet ? 'set' : 'missing'}</TechRow>
              <TechRow label="WHATSAPP_APP_SECRET">{status.appSecretSet ? 'set' : 'missing (recommended)'}</TechRow>
              <TechRow label="Numbers in WHATSAPP_AUTHORIZED_USERS">{status.authorizedSenders}</TechRow>
              <TechRow label="Users with a phone number">{status.registeredPhoneUsers}</TechRow>
              {status.agent && <TechRow label="AI replies">{status.agent.label}{status.agent.fallback.length ? ` · fallback ${status.agent.fallback.join(', ')}` : ''}</TechRow>}
              {status.missing.length > 0 && <TechRow label="Missing">{status.missing.join(', ')}</TechRow>}
            </dl>
          </div>
        </div>
        <div className="space-y-4">
          <div>
            <div className="eyebrow mb-1.5">Webhook</div>
            <div className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-3">Path</span>
                {copyButton(status.webhookPath, 'path', 'Webhook path copied')}
              </div>
              <div className="mt-0.5 break-all font-mono text-[11.5px] font-semibold text-ink">{status.webhookPath}</div>
              {publicUrl && (
                <>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-ink-3">Public callback URL</span>
                    {copyButton(publicUrl, 'public', 'Callback URL copied')}
                  </div>
                  <div className="mt-0.5 break-all font-mono text-[11.5px] font-semibold text-ink">{publicUrl}</div>
                </>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
                GET verifies Meta’s subscribe challenge against WHATSAPP_VERIFY_TOKEN. POST checks the X-Hub-Signature-256 HMAC with WHATSAPP_APP_SECRET before processing.
                {status.webhookPort
                  ? ` A webhook-only listener runs on port ${status.webhookPort}${publicUrl ? '; the free Cloudflare quick tunnel exposes only that port, changes on every npm run dev:full restart and is passed to Meta automatically.' : '. Set WHATSAPP_TUNNEL=cloudflared and start npm run dev:full for a free public HTTPS link.'}`
                  : ' Set WHATSAPP_WEBHOOK_PORT and WHATSAPP_TUNNEL=cloudflared, then start npm run dev:full for a free public HTTPS link that exposes only the webhook.'}
              </p>
            </div>
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="eyebrow">Settings file example (.env)</span>
              {copyButton(ENV_SAMPLE, 'env', 'Example settings copied')}
            </div>
            <pre className="muted-scroll overflow-x-auto rounded-xl border border-line bg-[#0A111C] px-3 py-2.5 font-mono text-[11px] leading-relaxed text-[#B9C6D8]">{ENV_SAMPLE}</pre>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-3">Optional: WHATSAPP_API_BASE_URL points at a mock or proxy; WHATSAPP_GRAPH_VERSION overrides v21.0. Restart the server after changing the file. Staff can also be linked by adding a phone number to their account under Users &amp; Access.</p>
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
  const connectionStyle = connection ? connectionStyles[connection.tone] : null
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
      toast.success('Message sent to WhatsApp', `${phoneLabel(result.to)}${result.recordId ? ' · with record details' : ''}`)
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
    <div className="space-y-5">
      <PageHeader
        eyebrow="Communication"
        title="WhatsApp Centre"
        description="Send record alerts to staff on WhatsApp, and let linked staff ask Biggie about site records or report issues from their phone."
        actions={
          <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={statusQuery.isFetching ? 'animate-spin' : ''} />} onClick={refresh}>Refresh</Button>
        }
      />

      {statusQuery.isError && <ErrorState message={(statusQuery.error as Error).message} onRetry={refresh} />}

      {statusQuery.isLoading && (
        <div className="surface space-y-3 p-5"><Skeleton className="h-5 w-56" /><Skeleton className="h-3 w-full max-w-xl" /><Skeleton className="h-3 w-2/3" /></div>
      )}

      {status && connection && connectionStyle && (
        <>
          {/* Connection status, from the live check with Meta */}
          <section className={cn('relative overflow-hidden rounded-[1.35rem] border p-4 sm:p-5', connectionStyle.box)} role={connection.tone === 'critical' ? 'alert' : 'status'}>
            <div className="flex flex-wrap items-start gap-3.5">
              <span className={cn('grid size-11 shrink-0 place-items-center rounded-2xl border', connectionStyle.icon)} aria-hidden="true">
                {connection.tone === 'success' ? <CheckCircle2 size={21} /> : connection.tone === 'critical' ? <XCircle size={21} /> : connection.tone === 'warning' ? <AlertTriangle size={21} /> : <Loader2 size={21} className="animate-spin" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-[16px] font-semibold tracking-tight text-ink">{connection.title}</h2>
                  <Badge tone={connectionStyle.badge} dot>{connection.badge}</Badge>
                </div>
                <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-ink-2">{connection.text}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {agent && (
                    <span className={cn('inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold', agentOn ? 'border-gold-bright/30 bg-gold-soft text-gold' : 'border-line bg-surface-2 text-ink-2')}>
                      <Sparkles size={11} />{agentOn ? 'Biggie AI replies on' : 'Basic automatic replies'}
                    </span>
                  )}
                  <span className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold text-ink-2">{linkedPhones} staff phone{linkedPhones === 1 ? '' : 's'} linked</span>
                  {freeTier && <span className="rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold text-ink-2">{freeTier.remaining.toLocaleString('en-IN')} free replies left this month</span>}
                  {Boolean(status.pendingReplies) && <span className="inline-flex items-center gap-1 rounded-lg border border-info/25 bg-info-soft px-2.5 py-1 text-[11px] font-bold text-info"><Loader2 size={11} className="animate-spin" />Replying to {status.pendingReplies}</span>}
                </div>
              </div>
              {configured && (
                <div className="w-full pl-[3.6rem] sm:w-auto sm:pl-0">
                  <Button variant="secondary" size="xs" icon={<RefreshCw size={12} className={healthRefreshing ? 'animate-spin' : undefined} />} onClick={() => void refreshHealth()} disabled={healthRefreshing}>
                    Check again
                  </Button>
                </div>
              )}
            </div>
          </section>

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            {/* Composer */}
            <section className="surface overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-9 place-items-center rounded-xl border border-gold-bright/25 bg-gold-soft text-gold"><Send size={16} /></span>
                  <div>
                    <div className="eyebrow">Outgoing</div>
                    <h2 className="font-display text-[15px] font-semibold tracking-tight text-ink">Send a WhatsApp message</h2>
                  </div>
                </div>
                <Badge tone={connectionStyle.badge} dot>{connection.badge}</Badge>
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    {([['record', 'Share a record', <FileText key="r" size={13} />], ['custom', 'Write a message', <MessageCircle key="c" size={13} />]] as const).map(([value, label, icon]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => { setMode(value); setSendError(null) }}
                        aria-pressed={mode === value}
                        className={cn('inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12px] font-bold transition-colors', mode === value ? 'border-gold-bright/45 bg-gold-soft text-gold' : 'border-line bg-surface-2 text-ink-2 hover:border-ink-3/40 hover:text-ink')}
                      >
                        {icon}{label}
                      </button>
                    ))}
                  </div>

                  <label className="block">
                    <span className="label">WhatsApp number</span>
                    <span className="relative block">
                      <Phone size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                      <input value={to} onChange={(event) => setTo(event.target.value)} className="field pl-9 font-mono" placeholder="+91 98765 43210" inputMode="tel" autoComplete="off" aria-label="WhatsApp number" />
                    </span>
                    <span className="mt-1.5 block text-[11px] leading-relaxed text-ink-3">Include the country code (+91 for India). Spaces don’t matter.</span>
                  </label>

                  {mode === 'record' ? (
                    <div className="space-y-3">
                      <div>
                        <span className="label">Record to share</span>
                        {selectedRecord ? (
                          <div className="rounded-xl border border-gold-bright/35 bg-gold-soft/40 p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge tone={statusTone(selectedRecord.status)}>{selectedRecord.status}</Badge>
                                  {selectedRecord.priority && <Badge tone="neutral">{selectedRecord.priority}</Badge>}
                                  <span className="font-mono text-[11px] font-bold text-ink-3">{selectedRecord.code}</span>
                                </div>
                                <div className="mt-1 text-[13px] font-bold text-ink">{selectedRecord.name}</div>
                                <div className="mt-0.5 text-[11.5px] text-ink-2">{selectedDefinition?.label ?? selectedRecord.type} · {selectedDefinition?.dateLabel ?? 'Due date'} {formatDate(selectedRecord.date)} · {selectedDefinition?.ownerLabel ?? 'Owner'}: {selectedRecord.owner}</div>
                              </div>
                              <Button size="xs" variant="secondary" onClick={() => { setSelectedRecord(null); setSendError(null) }}>Choose another</Button>
                            </div>
                            <p className="mt-2 text-[11px] leading-relaxed text-ink-3">The message is built from the record as it is when you send: type, title, status, date, owner and key details.</p>
                          </div>
                        ) : (
                          <>
                            <div className="relative">
                              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                              <input value={recordQuery} onChange={(event) => setRecordQuery(event.target.value)} className="field pl-9" placeholder="Search by title, number or owner…" aria-label="Search records to share" autoComplete="off" />
                              {recordsQuery.isFetching && <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-ink-3" />}
                            </div>
                            <div className="muted-scroll mt-2 max-h-[228px] space-y-1 overflow-y-auto pr-1">
                              {recordsQuery.isLoading && Array.from({ length: 4 }).map((_, index) => <div key={index} className="rounded-xl border border-line-soft p-2.5"><Skeleton className="h-3 w-2/3" /><Skeleton className="mt-1.5 h-2.5 w-1/3" /></div>)}
                              {recordsQuery.isError && <p className="rounded-xl border border-critical/25 bg-critical-soft px-3 py-2 text-[12px] text-critical">{(recordsQuery.error as Error).message}</p>}
                              {!recordsQuery.isLoading && !recordsQuery.isError && shareRecords.length === 0 && (
                                <p className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-4 text-center text-[12px] leading-relaxed text-ink-2">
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
                                    className="flex w-full items-center gap-2.5 rounded-xl border border-line-soft bg-surface-2/40 px-2.5 py-2 text-left transition-colors hover:border-gold-bright/40 hover:bg-surface-2"
                                  >
                                    <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface text-gold" title={label} aria-hidden="true"><Icon size={15} /></span>
                                    <span className="min-w-0 flex-1">
                                      <span className="block truncate text-[12.5px] font-bold text-ink">{record.name}</span>
                                      <span className="mt-0.5 block truncate text-[11px] text-ink-3">{label} · {formatDate(record.date)} · <span className="font-mono">{record.code}</span></span>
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
                        <span className="mt-1.5 block text-[11px] text-ink-3">Shown in bold at the top, for example “Observation alert” or “Permit expiring today”.</span>
                      </label>
                    </div>
                  ) : (
                    <label className="block">
                      <span className="label flex items-center justify-between gap-2"><span>Message</span><span className="font-mono font-semibold normal-case tracking-normal text-ink-3">{message.length} / 4096</span></span>
                      <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={5} maxLength={4096} className="field resize-y leading-relaxed" placeholder="Write your message…" aria-label="WhatsApp message" />
                      <span className="mt-1.5 block text-[11px] leading-relaxed text-ink-3">Plain text only. The message is kept in the log below; it isn’t added to any register.</span>
                    </label>
                  )}

                  {sendError && (
                    <InlineAlert tone="critical" title="Message not sent">
                      {sendError}{sendErrorHint}
                    </InlineAlert>
                  )}

                  {lastSent && (
                    <div className="rounded-xl border border-success/30 bg-success-soft/60 p-3">
                      <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-bold text-success" title={lastSent.messageId ?? undefined}><CheckCircle2 size={14} /> Sent to {phoneLabel(lastSent.to)}</div>
                      <div className="mt-1 text-[11px] text-ink-2">WhatsApp accepted it for delivery{lastSent.recordId ? ' with the record details' : ''}. This is what they will see:</div>
                      <pre className="muted-scroll mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface px-2.5 py-2 font-sans text-[12px] leading-relaxed text-ink-2">{lastSent.preview}</pre>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3.5">
                    <span className="text-[11px] leading-relaxed text-ink-3">Every message is kept in the log below with its result.</span>
                    <Button type="submit" variant="primary" size="sm" loading={sending} icon={<Send size={13} />}>{sending ? 'Sending…' : 'Send WhatsApp'}</Button>
                  </div>
                </form>
              )}
            </section>

            {/* Incoming: how staff use it */}
            <section className="surface overflow-hidden">
              <div className="flex items-center gap-2.5 border-b border-line-soft px-4 py-3 sm:px-5">
                <span className="grid size-9 place-items-center rounded-xl border border-info/25 bg-info-soft text-info"><Users size={16} /></span>
                <div>
                  <div className="eyebrow">Incoming</div>
                  <h2 className="font-display text-[15px] font-semibold tracking-tight text-ink">How staff use it</h2>
                </div>
              </div>
              <div className="space-y-4 p-4 sm:p-5">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border border-line bg-surface-2/50 px-3 py-2.5">
                    <div className="text-[11px] font-bold text-ink-3">Linked staff phones</div>
                    <div className="mt-1 font-display text-[20px] font-semibold leading-none text-ink">{linkedPhones}</div>
                    <div className="mt-1 text-[11px] leading-snug text-ink-3">
                      Only these numbers get answers.
                      {context?.canManageUsers ? <> <button type="button" onClick={() => navigate('users')} className="font-bold text-gold hover:underline">Add phones</button></> : null}
                    </div>
                  </div>
                  <div className="rounded-xl border border-line bg-surface-2/50 px-3 py-2.5">
                    <div className="text-[11px] font-bold text-ink-3">Free replies left</div>
                    <div className={cn('mt-1 font-display text-[20px] font-semibold leading-none', nearLimit ? 'text-critical' : 'text-ink')}>{freeTier ? freeTier.remaining.toLocaleString('en-IN') : '—'}</div>
                    {freeTier ? (
                      <>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label="Free replies used this month" aria-valuemin={0} aria-valuemax={freeTier.limit} aria-valuenow={freeTier.used}>
                          <div className={cn('h-full rounded-full transition-all', nearLimit ? 'bg-critical' : 'bg-success')} style={{ width: `${freePercent}%` }} />
                        </div>
                        <div className="mt-1 text-[11px] leading-snug text-ink-3">of {freeTier.limit.toLocaleString('en-IN')} this month</div>
                      </>
                    ) : (
                      <div className="mt-1 text-[11px] leading-snug text-ink-3">{healthQuery.isLoading ? 'Checking…' : 'Not available'}</div>
                    )}
                  </div>
                </div>
                {freeTier && (
                  <p className="text-[11px] leading-relaxed text-ink-3">Meta gives 1,000 free replies a month. With no payment card on the WhatsApp account, replies pause after that until {formatDate(freeTier.resetsOn)}, so you are never charged. Messages staff send in are always free.</p>
                )}

                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-bold text-ink-2"><Sparkles size={12} className="text-gold" />{agentOn ? 'Staff can write normally, for example:' : 'Messages staff can send:'}</div>
                  <ul className="space-y-2">
                    {examples.map((item) => (
                      <li key={item.title} className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2.5">
                        <div className="text-[12px] font-bold text-ink">{item.title}</div>
                        <p className="mt-1 whitespace-pre-wrap break-words rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] leading-relaxed text-ink">“{item.example}”</p>
                        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">{item.note}</p>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex items-start gap-2 rounded-xl border border-line bg-surface-2/40 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-2">
                  <ShieldCheck size={14} className="mt-0.5 shrink-0 text-success" />
                  <span><span className="font-bold text-ink">Safe by design.</span> Unknown numbers get no data. Each person only sees records their role and project allow. {agentOn ? 'Biggie can read and prepare drafts, but nothing is saved or changed until the person replies YES.' : 'Records are only created when the person’s role allows it.'}</span>
                </div>
              </div>
            </section>
          </div>

          {/* Message log */}
          <section className="surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-9 place-items-center rounded-xl border border-line bg-surface-2 text-ink-2"><MessageCircle size={16} /></span>
                <div>
                  <div className="eyebrow">Message log</div>
                  <h2 className="font-display text-[15px] font-semibold tracking-tight text-ink">WhatsApp messages</h2>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="success">{counts.sent} sent</Badge>
                <Badge tone={counts.failed ? 'critical' : 'neutral'}>{counts.failed} not sent</Badge>
                <Badge tone="info">{counts.inbound} received</Badge>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 border-b border-line-soft px-4 py-2.5 sm:px-5">
              {(['all', 'inbound', 'outbound', 'failed'] as const).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setLogFilter(filter)}
                  aria-pressed={logFilter === filter}
                  className={cn('rounded-lg px-2.5 py-1 text-[11.5px] font-bold transition-colors', logFilter === filter ? 'bg-gold-soft text-gold' : 'text-ink-2 hover:bg-surface-3 hover:text-ink')}
                >
                  {filter === 'all' ? `All ${messages.length}` : filter === 'failed' ? `Not sent ${counts.failed}` : filter === 'inbound' ? `Received ${counts.inbound}` : `Sent by us ${counts.sent + counts.failed}`}
                </button>
              ))}
              {!context?.isAdmin && <span className="ml-auto flex items-center gap-1 text-[11px] text-ink-3"><Info size={11} />Showing messages you sent or received</span>}
            </div>

            {messages.length === 0 ? (
              <EmptyState
                icon={<MessageCircle size={22} />}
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
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-4 py-2.5 text-[11px] text-ink-3 sm:px-5">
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
