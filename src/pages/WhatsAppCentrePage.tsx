import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, ChevronDown, CircleAlert, Loader2, MessageCircle, MessageSquareReply, Phone, Search, Send } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getRecords, getWhatsAppHealth, getWhatsAppStatus, sendWhatsApp } from '../lib/api'
import { useCopyToClipboard, useDebounced } from '../lib/hooks'
import { registerDefinition } from '../lib/registers'
import type { RecordRow, WhatsAppHealth, WhatsAppMessage, WhatsAppSendResponse, WhatsAppStatus } from '../lib/types'
import { cn, formatDate, formatDateTime, formatTime, statusTone, todayISO } from '../lib/utils'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { Badge, Button, PageHeader, Panel, RefreshButton, SignMark } from '../components/ui/primitives'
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

/** Days of history in the small bar charts on the figures. */
const SPARK_DAYS = 14
/** Messages listed before "Show more". */
const PAGE_SIZE = 25

/** A search box earns its place only on a long log. */
const SEARCH_FROM = 9
/** The figure tiles show from this many messages. */
const FIGURES_FROM = 6

type LogFilter = 'all' | 'inbound' | 'sent' | 'failed'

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
  if (!phone) return 'Unknown number'
  const digits = phone.replace(/^\+/, '')
  // Indian mobile numbers read best in the usual 5 + 5 groups.
  return /^91\d{10}$/.test(digits) ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`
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

const isInbound = (message: WhatsAppMessage) => message.direction === 'inbound'
const isFailed = (message: WhatsAppMessage) => message.status === 'failed'
/** Handed to WhatsApp by this server: record alerts, typed messages and replies to staff. */
const isSent = (message: WhatsAppMessage) => message.direction === 'outbound' && !isFailed(message)

const pad = (value: number) => String(value).padStart(2, '0')

/** The calendar day of a time on this device's clock, as YYYY-MM-DD. */
function dayKey(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dayHeading(day: string): string {
  if (day === todayISO()) return 'Today'
  if (day === todayISO(-1)) return 'Yesterday'
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long' }).format(new Date(`${day}T00:00:00`))
  return `${weekday}, ${formatDate(day)}`
}

/** Messages a day over the last SPARK_DAYS days, oldest first, for the figures' bar charts. */
function perDay(messages: WhatsAppMessage[], keep: (message: WhatsAppMessage) => boolean): number[] {
  const counts = new Map<string, number>()
  for (const message of messages) {
    if (!keep(message)) continue
    const day = dayKey(message.createdAt)
    counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  return Array.from({ length: SPARK_DAYS }, (_, index) => counts.get(todayISO(index - (SPARK_DAYS - 1))) ?? 0)
}

/** Staff messages that got something back: a message sent to the same number after them. */
function answeredCount(messages: WhatsAppMessage[]): number {
  const waiting = new Map<string, number>()
  let answered = 0
  for (const message of [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (isInbound(message)) waiting.set(message.phone, (waiting.get(message.phone) ?? 0) + 1)
    else if (isSent(message) && waiting.get(message.phone)) {
      answered += waiting.get(message.phone) ?? 0
      waiting.delete(message.phone)
    }
  }
  return answered
}

type ConnectionTone = 'success' | 'critical' | 'warning' | 'neutral'
interface Connection { tone: ConnectionTone; badge: string; title: string; text: string }

/** Connection state for people on site, from the live check with Meta (not just "settings are filled in"). */
function connectionOf(status: WhatsAppStatus, health: WhatsAppHealth | undefined, checking: boolean, agentOn: boolean): Connection {
  const notSetUp: Connection = {
    tone: 'neutral', badge: 'Not set up', title: 'WhatsApp is not set up yet',
    text: 'Messages can’t be sent or received until IT adds the WhatsApp account details. The steps are under “For your IT person” at the end of this page.',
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
    return { tone: 'critical', badge: 'Not working', title: 'The WhatsApp access has expired', text: 'Ask IT to create a new access token in Meta and put it in the settings file. Until then messages can’t be sent or received.' }
  }
  if (meta.state === 'unconfigured') return notSetUp
  return { tone: 'warning', badge: 'Needs attention', title: 'Couldn’t reach WhatsApp just now', text: 'WhatsApp (Meta) did not answer the connection check. It may still be working. Check again in a few minutes.' }
}

/** One message in the log: time, number and result, then the words sent or received. */
function MessageRow({ message, actorLabel, projectLabel, onOpenRecord }: { message: WhatsAppMessage; actorLabel: string | null; projectLabel: string | null; onOpenRecord: (record: { id: string }) => void }) {
  const [expanded, setExpanded] = useState(false)
  const inbound = isInbound(message)
  const failed = isFailed(message)
  const tone = failed ? 'critical' : inbound ? 'info' : message.status === 'sent' ? 'success' : 'neutral'
  const failure = failed ? splitFailure(message.detail) : null
  const text = failure ? failure.body : message.detail
  // Offer "Show all" only when the words really run past three lines at this width.
  const textRef = useRef<HTMLSpanElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  useEffect(() => {
    const element = textRef.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setOverflowing(element.scrollHeight > element.clientHeight + 1))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const long = expanded || overflowing
  return (
    <li className="grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-3 px-4 py-3 sm:px-5 @3xl:grid-cols-[5rem_minmax(0,1fr)] @3xl:gap-x-5">
      <time dateTime={message.createdAt} title={formatDateTime(message.createdAt)} className="tabular whitespace-nowrap pt-0.5 text-label font-semibold text-ink-2">{formatTime(message.createdAt)}</time>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="tabular text-ui font-semibold text-ink">{inbound ? 'From' : 'To'} {phoneLabel(message.phone)}</span>
          <Badge tone={tone}>{statusWord(message.status)}</Badge>
        </div>
        {(actorLabel || projectLabel) && (
          <div className="mt-0.5 text-label text-ink-2">
            {actorLabel && <>{inbound ? 'Linked to ' : 'By '}<span className="font-semibold text-ink">{actorLabel}</span></>}
            {actorLabel && projectLabel ? ', ' : ''}
            {projectLabel}
          </div>
        )}
        {failure && <p className="mt-1.5 text-label font-semibold text-ink">Reason: {failure.reason}</p>}
        {(text || !failure) && (
          <p className="mt-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-ui leading-relaxed text-ink">
            <span ref={textRef} className={cn('block whitespace-pre-wrap break-words', !expanded && 'line-clamp-3')}>{text || '—'}</span>
          </p>
        )}
        {(long || message.recordId) && (
          <div className="-ml-2 mt-0.5 flex flex-wrap items-center">
            {long && <button type="button" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded} className="h-10 rounded-md px-2 text-label font-semibold text-ink-2 hover:bg-surface-3 hover:text-ink">{expanded ? 'Show less' : 'Show all'}</button>}
            {message.recordId && <button type="button" onClick={() => onOpenRecord({ id: message.recordId as string })} className="inline-flex h-10 items-center gap-1 rounded-md px-2 text-label font-semibold text-action hover:bg-info-soft">Open record</button>}
          </div>
        )}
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

const detailsSummary = 'flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2.5 text-ui font-semibold text-ink transition-colors hover:bg-surface-2 sm:px-5 [&::-webkit-details-marker]:hidden'

/** What staff can send from their phone, and the limits that keep it safe and free. */
function StaffGuide({ agentOn, examples, freeTier, linkedPhones, canManageUsers, onOpenUsers }: {
  agentOn: boolean
  examples: HelpExample[]
  freeTier?: WhatsAppHealth['freeTier']
  linkedPhones: number
  canManageUsers: boolean
  onOpenUsers: () => void
}) {
  return (
    <details className="group">
      <summary className={detailsSummary}>
        <span className="min-w-0 flex-1">How staff use it</span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="border-t border-line-soft p-4 sm:p-5">
        <h3 className="text-ui font-semibold text-ink">{agentOn ? 'Staff can write normally, for example:' : 'Messages staff can send:'}</h3>
        <ul className="mt-3 grid gap-x-8 gap-y-4 @3xl:grid-cols-2">
          {examples.map((item) => (
            <li key={item.title} className="min-w-0">
              <div className="text-label font-semibold text-ink-2">{item.title}</div>
              <p className="mt-1 whitespace-pre-wrap break-words rounded-md bg-surface-2 px-2.5 py-1.5 text-ui leading-relaxed text-ink">“{item.example}”</p>
              <p className="mt-1.5 text-label leading-relaxed text-ink-2">{item.note}</p>
            </li>
          ))}
        </ul>
        <div className="mt-5 grid gap-x-8 gap-y-3 border-t border-line-soft pt-4 text-label leading-relaxed text-ink-2 @3xl:grid-cols-2">
          <p className="flex gap-2.5">
            <SignMark tone="success" size={12} className="mt-1 shrink-0" />
            <span>
              <span className="font-semibold text-ink">Safe by design. </span>
              Only linked phones get answers ({linkedPhones.toLocaleString('en-IN')} linked now), and unknown numbers get no data. Each person only sees records their role and project allow. {agentOn ? 'Biggie can read and prepare drafts, but nothing is saved or changed until the person replies YES.' : 'Records are only created when the person’s role allows it.'}
              {canManageUsers && <> <button type="button" onClick={onOpenUsers} className="font-semibold text-action underline-offset-2 hover:underline">Add staff phones</button></>}
            </span>
          </p>
          {freeTier && (
            <p className="flex gap-2.5">
              <SignMark tone="info" size={12} className="mt-1 shrink-0" />
              <span>
                <span className="font-semibold text-ink">Never charged. </span>
                Meta gives {freeTier.limit.toLocaleString('en-IN')} free replies a month. With no payment card on the WhatsApp account, replies pause after that until {formatDate(freeTier.resetsOn)}. Messages staff send in are always free.
              </span>
            </p>
          )}
        </div>
      </div>
    </details>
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
    <details className="group">
      <summary className={detailsSummary}>
        <span className="min-w-0 flex-1">For your IT person</span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="grid gap-5 border-t border-line-soft p-4 sm:p-5 @4xl:grid-cols-2 @4xl:gap-8">
        <div className="min-w-0 space-y-5">
          <div>
            <h3 className="mb-1.5 text-ui font-semibold text-ink">Set-up steps</h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-label leading-relaxed text-ink-2">
              <li>Create a WhatsApp Business app in Meta and note its access token and phone number ID.</li>
              <li>Copy the settings file example below into the server’s settings file and fill in your values.</li>
              <li>Restart the server, then give Meta the webhook link shown under Webhook.</li>
              <li>Add each staff member’s WhatsApp number to their account under Users and access.</li>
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
              {meta?.testNumber && <li>This is Meta’s free test number: it only talks to up to 5 phone numbers verified in Meta, under WhatsApp, then API Setup.</li>}
              {meta?.state === 'ok' && (
                <li>
                  {deliveringHere
                    ? 'Meta delivers incoming messages to this server’s current link (updated automatically on every start).'
                    : meta.deliveringTo
                      ? `Meta delivers to a different link than this server’s current one.${publicUrl ? ' Restart npm run dev:full to update it.' : ''}`
                      : 'Meta has no callback URL yet. Do the one-time webhook setup in the Meta app (under WhatsApp, then Configuration).'}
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
        <div className="min-w-0 space-y-5">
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
            <p className="mt-2 text-label leading-relaxed text-ink-2">Optional: WHATSAPP_API_BASE_URL points at a mock or proxy; WHATSAPP_GRAPH_VERSION overrides v21.0. Restart the server after changing the file. Staff can also be linked by adding a phone number to their account under Users and access.</p>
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
  const [logFilter, setLogFilter] = useState<LogFilter>('all')
  const [logSearch, setLogSearch] = useState('')
  const [shown, setShown] = useState(PAGE_SIZE)

  const recordsQuery = useQuery({
    queryKey: ['wa-share-records', projectId, debouncedRecordQuery],
    queryFn: ({ signal }) => getRecords({ q: debouncedRecordQuery, limit: 12 }, signal),
    enabled: mode === 'record' && !selectedRecord,
    staleTime: 10_000,
  })
  const shareRecords = recordsQuery.data?.records ?? []
  const selectedDefinition = selectedRecord ? registerDefinition(selectedRecord.type) : null

  const figures = useMemo(() => {
    const failedMessages = messages.filter((item) => item.direction === 'outbound' && isFailed(item))
    const sentMessages = messages.filter(isSent)
    return {
      inbound: messages.filter(isInbound).length,
      sent: sentMessages.length,
      failed: failedMessages.length,
      answered: answeredCount(messages),
      receivedPerDay: perDay(messages, isInbound),
      sentPerDay: perDay(messages, isSent),
    }
  }, [messages])

  const currentProject = projects.find((project) => project.id === projectId) ?? (projects.length === 1 ? projects[0] : undefined)
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? null
  const actorName = (actorId: string) => {
    if (!actorId) return null
    if (actorId === context?.actorId) return 'you'
    return actorId === 'local-developer' ? 'the local test account' : actorId
  }

  // The filter offers only the kinds of message that are in the log, and shows only when there are two or more.
  const kinds = [
    { value: 'inbound' as const, label: 'Received', count: figures.inbound },
    { value: 'sent' as const, label: 'Sent', count: figures.sent },
    { value: 'failed' as const, label: 'Not sent', count: messages.filter(isFailed).length },
  ].filter((kind) => kind.count > 0)
  const filterOptions: Array<{ value: LogFilter; label: string }> = kinds.length > 1
    ? [{ value: 'all', label: 'All' }, ...kinds.map(({ value, label }) => ({ value, label }))]
    : []
  const activeFilter: LogFilter = filterOptions.some((option) => option.value === logFilter) ? logFilter : 'all'
  const showLogSearch = messages.length >= SEARCH_FROM

  const filteredMessages = useMemo(() => {
    const words = showLogSearch ? logSearch.trim().toLowerCase() : ''
    const digits = words.replace(/\D/g, '')
    return messages.filter((item) => {
      if (activeFilter === 'inbound' && !isInbound(item)) return false
      if (activeFilter === 'sent' && !isSent(item)) return false
      if (activeFilter === 'failed' && !isFailed(item)) return false
      if (!words) return true
      return item.detail.toLowerCase().includes(words)
        || (digits.length >= 3 && item.phone.includes(digits))
        || statusWord(item.status).toLowerCase().includes(words)
    })
  }, [messages, activeFilter, logSearch, showLogSearch])

  const visibleMessages = filteredMessages.slice(0, shown)
  const dayGroups = useMemo(() => {
    const groups: Array<{ day: string; items: WhatsAppMessage[] }> = []
    for (const item of visibleMessages) {
      const day = dayKey(item.createdAt)
      const last = groups[groups.length - 1]
      if (last && last.day === day) last.items.push(item)
      else groups.push({ day, items: [item] })
    }
    return groups
  }, [visibleMessages])

  const clearLogFilters = () => { setLogFilter('all'); setLogSearch(''); setShown(PAGE_SIZE) }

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
  const usedShare = freeTier ? Math.min(1, freeTier.used / Math.max(1, freeTier.limit)) : 0
  const nearLimit = freeTier ? freeTier.used >= freeTier.limit * 0.9 : false
  const tokenExpired = health?.meta.state === 'token_invalid'
  const canManageUsers = Boolean(context?.canManageUsers)
  const checking = connection?.badge === 'Checking'
  // When WhatsApp isn't working the page says so once, under its title.
  const connectionAlert: { tone: 'critical' | 'warning'; title: string; text: string } | null = !connection || connection.tone === 'success' || checking
    ? null
    : { tone: connection.tone === 'critical' ? 'critical' : 'warning', title: connection.title, text: connection.text }
  // The form is left out for a role that cannot send, and while sending is certain to fail: WhatsApp is not set up
  // or its access has expired. The alert under the title says what to do.
  const showComposer = canSend && configured && connection?.tone !== 'critical'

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

  // What to do about a failed send, unless the page already says it at the top.
  const sendErrorHint = sendError && !connectionAlert
    ? sendError.toLowerCase().includes('not configured')
      ? ' WhatsApp is not set up yet. Ask IT to finish the setup.'
      : tokenExpired || /auth|token/i.test(sendError)
        ? ' The WhatsApp access has expired. Ask IT to create a new access token in Meta and put it in the settings file.'
        : ''
    : ''

  // A small chart of the last days is drawn only when at least three of them have messages.
  const enoughDays = (days: number[]) => days.filter((count) => count > 0).length >= 3
  const kpis: KpiItem[] = [
    {
      id: 'received', label: 'Received', value: figures.inbound, icon: ArrowDownLeft, tone: 'info',
      hint: figures.inbound ? `${figures.answered.toLocaleString('en-IN')} answered` : undefined,
      ...(enoughDays(figures.receivedPerDay) ? { spark: figures.receivedPerDay, sparkKind: 'bars' as const } : {}),
    },
    {
      id: 'sent', label: 'Sent', value: figures.sent, icon: ArrowUpRight, tone: 'success',
      ...(enoughDays(figures.sentPerDay) ? { spark: figures.sentPerDay, sparkKind: 'bars' as const } : {}),
    },
    { id: 'failed', label: 'Not sent', value: figures.failed, icon: CircleAlert, tone: figures.failed ? 'critical' : 'neutral' },
    ...(freeTier ? [{
      id: 'free', label: 'Free replies left', value: freeTier.remaining, unit: `of ${freeTier.limit.toLocaleString('en-IN')}`, icon: MessageSquareReply,
      tone: nearLimit ? 'critical' as const : usedShare >= 0.75 ? 'warning' as const : 'success' as const,
      hint: `Resets ${formatDate(freeTier.resetsOn)}`,
    }] : []),
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="WhatsApp centre"
        actions={
          <>
            <RefreshButton onClick={refresh} busy={statusQuery.isFetching} />
            {configured && <Button variant="secondary" loading={healthRefreshing} onClick={() => void refreshHealth()}>Check connection</Button>}
          </>
        }
      />

      {statusQuery.isError && <ErrorState message={(statusQuery.error as Error).message} onRetry={refresh} />}

      {statusQuery.isLoading && (
        <div className="surface space-y-3 p-5" aria-busy="true"><Skeleton className="h-5 w-56" /><Skeleton className="h-3 w-full max-w-xl" /><Skeleton className="h-3 w-2/3" /></div>
      )}

      {status && connection && (
        <>
          {connectionAlert && <InlineAlert tone={connectionAlert.tone} title={connectionAlert.title}>{connectionAlert.text}</InlineAlert>}

          {/* Figures sum up a log; a log of a few rows is read faster than its figures. */}
          {messages.length >= FIGURES_FROM && <KpiStrip items={kpis} columns={4} hideWhenEmpty label="WhatsApp messages" />}

          <div className={cn('grid gap-5', showComposer && 'xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]')}>
            {/* Sending: first on a phone, on the right on a wide screen. */}
            {showComposer && (
              <Panel
                title="Send a message"
                className="@container self-start xl:order-2"
                action={checking
                  ? <Badge tone="neutral" icon={<Loader2 size={12} className="animate-spin" />}>Checking</Badge>
                  : connection.tone === 'success' ? <Badge tone="success">{connection.badge}</Badge> : undefined}
              >
                <form onSubmit={submit} className="space-y-4" noValidate>
                  <SegmentedControl
                    value={mode}
                    onChange={(value) => { setMode(value); setSendError(null) }}
                    options={[{ value: 'record', label: 'Share a record' }, { value: 'custom', label: 'Write a message' }]}
                    className="w-full [&>button]:flex-1 [&>button]:justify-center"
                  />

                  <div className="grid gap-4 @3xl:grid-cols-2 @3xl:gap-x-5">
                    <label className="block min-w-0 @3xl:col-start-1 @3xl:row-start-1">
                      <span className="label">WhatsApp number</span>
                      <span className="relative block">
                        <Phone size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                        <input value={to} onChange={(event) => setTo(event.target.value)} className="field pl-9" placeholder="+91 98765 43210" inputMode="tel" autoComplete="off" aria-label="WhatsApp number" />
                      </span>
                      <span className="mt-1.5 block text-label leading-snug text-ink-2">With the country code, such as +91.</span>
                    </label>

                    {mode === 'record' ? (
                      <>
                        <div className="min-w-0 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1">
                          <span className="label">Record to share</span>
                          {selectedRecord ? (
                            <div className="rounded-lg border border-action bg-info-soft p-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge tone={statusTone(selectedRecord.status)}>{selectedRecord.status}</Badge>
                                <span className="tabular text-label font-semibold text-ink-2">{selectedRecord.code}</span>
                              </div>
                              <div className="mt-1 text-ui font-semibold text-ink">{selectedRecord.name}</div>
                              <div className="mt-0.5 text-label text-ink-2">{selectedDefinition?.label ?? selectedRecord.type}, {(selectedDefinition?.dateLabel ?? 'Due date').toLowerCase()} {formatDate(selectedRecord.date)}</div>
                              <Button variant="secondary" size="sm" className="mt-2.5 h-10" onClick={() => { setSelectedRecord(null); setSendError(null) }}>Choose another</Button>
                            </div>
                          ) : (
                            <>
                              <div className="relative">
                                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                                <input value={recordQuery} onChange={(event) => setRecordQuery(event.target.value)} className="field pl-9" placeholder="Search by title, number or owner" aria-label="Search records to share" autoComplete="off" />
                                {recordsQuery.isFetching && <Loader2 size={15} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-ink-3" />}
                              </div>
                              <div className="muted-scroll mt-2 max-h-[236px] overflow-y-auto rounded-lg border border-line">
                                {recordsQuery.isLoading && (
                                  <ul className="divide-y divide-line-soft">
                                    {Array.from({ length: 4 }).map((_, index) => <li key={index} className="px-3 py-2.5"><Skeleton className="h-3 w-2/3" /><Skeleton className="mt-1.5 h-2.5 w-1/3" /></li>)}
                                  </ul>
                                )}
                                {recordsQuery.isError && <p className="bg-critical-soft px-3 py-2 text-ui text-ink">{(recordsQuery.error as Error).message}</p>}
                                {!recordsQuery.isLoading && !recordsQuery.isError && shareRecords.length === 0 && (
                                  <p className="px-3 py-4 text-center text-ui leading-relaxed text-ink-2">
                                    {projectId === 'all' ? 'Pick one project to search its records.' : 'No records match this search.'}
                                  </p>
                                )}
                                {shareRecords.length > 0 && (
                                  <ul className="divide-y divide-line-soft">
                                    {shareRecords.map((record) => (
                                      <li key={record.id}>
                                        <button
                                          type="button"
                                          onClick={() => { setSelectedRecord(record); setSendError(null) }}
                                          className="flex min-h-12 w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2"
                                        >
                                          <span className="min-w-0 flex-1">
                                            <span className="block truncate text-ui font-semibold text-ink">{record.name}</span>
                                            <span className="mt-0.5 block truncate text-label text-ink-2">{registerDefinition(record.type)?.label ?? record.module}, {formatDate(record.date)}, <span className="tabular">{record.code}</span></span>
                                          </span>
                                          <Badge tone={statusTone(record.status)}>{record.status}</Badge>
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                        <label className="block min-w-0 @3xl:col-start-1 @3xl:row-start-2">
                          <span className="label">Message heading</span>
                          <input value={intro} onChange={(event) => setIntro(event.target.value)} maxLength={80} className="field" placeholder={DEFAULT_INTRO} aria-label="Message heading" />
                          <span className="mt-1.5 block text-label leading-snug text-ink-2">Shown in bold at the top of the message.</span>
                        </label>
                      </>
                    ) : (
                      <label className="block min-w-0 @3xl:col-start-2 @3xl:row-start-1">
                        <span className="label flex items-center justify-between gap-2"><span>Message</span><span className="tabular font-medium text-ink-2">{message.length} / 4096</span></span>
                        <textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={5} maxLength={4096} className="field resize-y leading-relaxed" placeholder="Write your message" aria-label="WhatsApp message" />
                      </label>
                    )}
                  </div>

                  {sendError && (
                    <InlineAlert tone="critical" title="Message not sent">
                      {sendError}{sendErrorHint}
                    </InlineAlert>
                  )}

                  {lastSent && (
                    <div className="rounded-lg bg-success-soft p-3" role="status">
                      <div className="flex flex-wrap items-center gap-2 text-ui font-semibold text-ink" title={lastSent.messageId ?? undefined}><SignMark tone="success" size={12} /> Sent to {phoneLabel(lastSent.to)}</div>
                      <pre className="muted-scroll mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface px-2.5 py-2 font-sans text-ui leading-relaxed text-ink-2">{lastSent.preview}</pre>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <Button type="submit" variant="primary" loading={sending} icon={<Send size={15} />} className="w-full @md:w-auto">{sending ? 'Sending' : 'Send message'}</Button>
                  </div>
                </form>
              </Panel>
            )}

            <Panel
              title="Messages"
              flush
              className="@container self-start xl:order-1"
              action={filterOptions.length > 0
                ? <SegmentedControl value={activeFilter} onChange={(value) => { setLogFilter(value); setShown(PAGE_SIZE) }} options={filterOptions} className="max-w-full flex-wrap" />
                : undefined}
            >
              {(showLogSearch || Boolean(status.pendingReplies)) && (
                <div className="space-y-2.5 border-b border-line-soft px-4 py-3 sm:px-5">
                  {showLogSearch && (
                    <div className="relative">
                      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                      <input type="search" value={logSearch} onChange={(event) => { setLogSearch(event.target.value); setShown(PAGE_SIZE) }} placeholder="Number or words" aria-label="Search the messages" className="field h-10 min-h-0 py-0 pl-9 text-ui" />
                    </div>
                  )}
                  {Boolean(status.pendingReplies) && (
                    <p className="flex items-center gap-2 text-label text-ink-2" role="status">
                      <Loader2 size={14} className="animate-spin text-ink-3" aria-hidden="true" />
                      Replying to {status.pendingReplies} message{status.pendingReplies === 1 ? '' : 's'} now
                    </p>
                  )}
                </div>
              )}

              {messages.length === 0 ? (
                <EmptyState icon={<MessageCircle size={22} strokeWidth={1.7} />} title="No messages yet" description="Messages you send and messages staff send in show here." />
              ) : filteredMessages.length === 0 ? (
                <EmptyState title="No messages match" action={<Button size="sm" variant="secondary" onClick={clearLogFilters}>Show every message</Button>} className="py-7" />
              ) : (
                <>
                  {dayGroups.map((group, index) => (
                    <section key={group.day} aria-label={dayHeading(group.day)}>
                      <h3 className={cn('border-b border-line-soft bg-surface-2 px-4 py-2 text-meta font-semibold text-ink-2 sm:px-5', index > 0 && 'border-t')}>{dayHeading(group.day)}</h3>
                      <ol className="divide-y divide-line-soft">
                        {group.items.map((item) => (
                          <MessageRow
                            key={item.waMessageId}
                            message={item}
                            actorLabel={actorName(item.actorId)}
                            projectLabel={projects.length > 1 ? projectName(item.projectId) : null}
                            onOpenRecord={openRecord}
                          />
                        ))}
                      </ol>
                    </section>
                  ))}
                  {shown < filteredMessages.length && (
                    <div className="border-t border-line-soft px-4 py-3 sm:px-5">
                      <Button size="sm" variant="secondary" className="h-10" onClick={() => setShown((current) => current + PAGE_SIZE)}>
                        Show {Math.min(PAGE_SIZE, filteredMessages.length - shown)} more
                      </Button>
                    </div>
                  )}
                </>
              )}
            </Panel>
          </div>

          <section className="@container surface divide-y divide-line-soft overflow-hidden" aria-label="Help and set-up">
            <StaffGuide agentOn={agentOn} examples={examples} freeTier={freeTier} linkedPhones={linkedPhones} canManageUsers={canManageUsers} onOpenUsers={() => navigate('users')} />
            <TechnicalDetails status={status} health={health} copied={copied} onCopy={copyText} />
          </section>
        </>
      )}
    </div>
  )
}
