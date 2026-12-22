import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity, AlertTriangle, CheckCircle2, ChevronDown, Clock3, Cloud, CloudUpload, Database, Download, MessageCircle, RefreshCw, Server, ShieldCheck, Sparkles, Users, Wrench, XCircle,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { createBackup, downloadBackup, getBackups, getSystem, getWhatsAppHealth } from '../lib/api'
import type { AuditEvent, DatabaseBackupInfo, SystemInfo, WhatsAppHealth } from '../lib/types'
import { cn, formatDateTime, formatRelative, humanizeAction, roleLabel, titleCase, type Tone } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { ErrorState, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  if (days > 0) return `${days}d ${hours}h ${minutes}m`
  if (hours > 0) return `${hours}h ${minutes}m ${String(secs).padStart(2, '0')}s`
  return `${minutes}m ${String(secs).padStart(2, '0')}s`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** "(187946 bytes)" in activity text → "(183.5 KB)". */
function tidyDetail(text: string) {
  return text.replace(/\((\d+) bytes\)/g, (_, bytes: string) => `(${formatBytes(Number(bytes))})`)
}

/** Status-change actions have names; other activity (sign-ins, WhatsApp, uploads) is written in sentence case. */
const ACTIVITY_LABELS: Record<string, string> = { login: 'Signed in', login_failed: 'Sign-in failed', logout: 'Signed out' }

function actionLabel(action: string) {
  if (ACTIVITY_LABELS[action]) return ACTIVITY_LABELS[action]
  const named = humanizeAction(action)
  const text = named !== titleCase(action) ? named : action.replace(/[_-]+/g, ' ').trim().replace(/^\w/, (char) => char.toUpperCase())
  return text.replace(/\bwhatsapp\b/gi, 'WhatsApp')
}

const MODULE_LABELS: Record<string, string> = {
  whatsapp: 'WhatsApp', legal_document: 'Legal documents', auth: 'Sign-in', user: 'Users', staff: 'Staff directory', security_team: 'Security team',
  id_card: 'ID cards', induction_document: 'Induction documents', setting: 'Settings', settings: 'Settings', backup: 'Backups', system: 'System',
}

function moduleLabel(module?: string) {
  if (!module) return null
  return MODULE_LABELS[module] ?? (module.includes('_') || module === module.toLowerCase() ? titleCase(module) : module)
}

/** Plain names for the server's own service checks; the original wording stays in the technical details. */
function friendlyCheck(check: SystemInfo['checks'][number], data: SystemInfo) {
  switch (check.name) {
    case 'API gateway': return { name: 'App server', detail: 'Responding normally' }
    case 'SQLite datastore': return { name: 'Database', detail: 'Saving and loading records normally' }
    case 'Document storage': return { name: 'Document storage', detail: data.storage?.cloud ? 'Uploaded files are kept in cloud storage' : 'Uploaded files are kept on the server' }
    case 'Biggie engine': return { name: 'Biggie assistant', detail: data.ai?.configured ? 'Using online AI' : 'Using built-in answers (no online AI)' }
    case 'Gate scanner bridge': return { name: 'Gate scanner', detail: 'QR scan by camera or typed code is available' }
    default: return { name: check.name, detail: check.detail }
  }
}

interface CheckRow { key: string; name: string; detail: string; tone: Tone; badge: string; icon: ReactNode }

function whatsappCheck(health: WhatsAppHealth | undefined, loading: boolean): CheckRow | null {
  const base = { key: 'whatsapp', name: 'WhatsApp', icon: <MessageCircle size={15} /> }
  if (!health) return loading ? { ...base, detail: 'Checking the connection…', tone: 'neutral', badge: 'Checking' } : null
  switch (health.meta.state) {
    case 'ok': return { ...base, detail: health.meta.number ? `Connected · sending as ${health.meta.number}` : 'Connected', tone: 'success', badge: 'Working' }
    case 'token_invalid': return { ...base, detail: 'Access has expired. Create a new access token in Meta and put it in the settings file.', tone: 'critical', badge: 'Disconnected' }
    case 'unconfigured': return { ...base, detail: 'WhatsApp is not connected to this site yet.', tone: 'neutral', badge: 'Not set up' }
    default: return { ...base, detail: 'WhatsApp (Meta) could not be reached just now.', tone: 'warning', badge: 'Could not check' }
  }
}

const toneBox: Record<Tone, string> = {
  success: 'border-success/25 bg-success-soft text-success', critical: 'border-critical/25 bg-critical-soft text-critical', warning: 'border-warning/25 bg-warning-soft text-warning',
  neutral: 'border-line bg-surface-2 text-ink-3', info: 'border-info/25 bg-info-soft text-info', gold: 'border-gold-bright/25 bg-gold-soft text-gold', violet: 'border-violet/25 bg-violet-soft text-violet',
}

function backupNameOrder(fileName: string) {
  const match = /^sentrava-backup-(\d{8}T\d{6}Z)(?:-(\d+))?\.sqlite$/.exec(fileName)
  return match ? { stamp: match[1], suffix: match[2] ? Number(match[2]) : 1 } : { stamp: fileName, suffix: 0 }
}

function BackupsPanel() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const backupsQuery = useQuery({ queryKey: ['system-backups'], queryFn: ({ signal }) => getBackups(signal), refetchInterval: 60000, retry: false })
  const backupMutation = useMutation({
    mutationFn: createBackup,
    onSuccess: ({ backup }) => {
      toast.success(
        backup.uploaded ? 'Backup saved and uploaded to cloud storage' : 'Backup saved on the server',
        `${formatBytes(backup.sizeBytes)} · ${backup.fileName}`,
      )
      void queryClient.invalidateQueries({ queryKey: ['system-backups'] })
      void queryClient.invalidateQueries({ queryKey: ['system'] })
    },
    onError: (error) => {
      toast.error('Backup failed', (error as Error).message)
      void queryClient.invalidateQueries({ queryKey: ['system-backups'] })
    },
  })
  const data = backupsQuery.data
  const rows = (() => {
    if (!data) return [] as DatabaseBackupInfo[]
    const merged = new Map<string, DatabaseBackupInfo>()
    for (const item of data.local) merged.set(item.fileName, { ...item })
    for (const item of data.cloud) merged.set(item.fileName, { ...item, location: 'cloud', uploaded: true })
    return [...merged.values()].sort((a, b) => {
      const left = backupNameOrder(a.fileName)
      const right = backupNameOrder(b.fileName)
      if (left.stamp !== right.stamp) return right.stamp.localeCompare(left.stamp)
      return right.suffix - left.suffix
    })
  })()
  const handleDownload = async (fileName: string) => {
    try {
      await downloadBackup(fileName)
      toast.success('Backup download started', fileName)
    } catch (error) {
      toast.error('Backup download failed', (error as Error).message)
    }
  }
  const buttonLabel = data?.cloudConfigured ? 'Back up to cloud' : 'Make a backup'
  return (
    <section className="surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="eyebrow">Backups</div>
          <h2 className="mt-0.5 font-display text-[15px] font-semibold tracking-tight text-ink">Database backups</h2>
          <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-ink-2">
            A backup is a full copy of every record, user and history entry at that moment.
            {data?.cloudConfigured
              ? ' Each copy is kept on the server and also uploaded to cloud storage. Older copies are removed automatically.'
              : ' Copies are kept on the server only. IT can connect cloud storage so copies are also kept off-site.'}
          </p>
        </div>
        <Button variant="primary" size="sm" icon={<CloudUpload size={13} />} onClick={() => backupMutation.mutate()} disabled={backupMutation.isPending}>
          {backupMutation.isPending ? 'Backing up…' : buttonLabel}
        </Button>
      </div>
      {data?.warning ? (
        <div className="mb-3 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-[12px] font-medium text-ink-2" role="status">{data.warning}</div>
      ) : null}
      {backupsQuery.isError && !data ? (
        <ErrorState message={(backupsQuery.error as Error)?.message ?? 'Backups could not be loaded.'} onRetry={() => { void backupsQuery.refetch() }} />
      ) : !data ? (
        <div className="space-y-2">{[...Array(2)].map((_, index) => <Skeleton key={index} className="h-12 rounded-xl" />)}</div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface-2/40 px-4 py-6 text-center text-[12.5px] text-ink-2">
          No backups yet. Use “{buttonLabel}” to make the first one.
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((item) => {
            const when = item.modifiedAt ?? item.createdAt
            return (
              <li key={item.fileName} className="flex flex-wrap items-center gap-2.5 rounded-xl border border-line-soft bg-surface-2/40 px-3.5 py-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-2"><Database size={14} /></span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-bold text-ink">{when ? formatDateTime(when) : 'Backup'}</div>
                  <div className="truncate text-[11px] text-ink-3" title={item.fileName}>{formatBytes(item.sizeBytes)} · {item.fileName}</div>
                </div>
                <Badge tone={item.location === 'cloud' ? 'success' : 'neutral'} dot>{item.location === 'cloud' ? 'In the cloud' : 'On the server only'}</Badge>
                <Button variant="secondary" size="sm" icon={<Download size={12} />} onClick={() => { void handleDownload(item.fileName) }}>Download</Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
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

/** Server details for whoever runs it: hidden by default so the page reads plainly for site staff. */
function TechnicalDetails({ data, health }: { data: SystemInfo; health?: WhatsAppHealth }) {
  const storage = data.storage
  return (
    <details className="surface group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-ink-2"><Wrench size={15} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold text-ink">Technical details (for IT)</span>
          <span className="block text-[11.5px] text-ink-3">Server, database, memory and service settings. Site staff don’t need this.</span>
        </span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4 border-t border-line-soft p-4 sm:p-5 lg:grid-cols-2">
        <div>
          <div className="eyebrow mb-1.5">Server</div>
          <dl className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-1">
            <TechRow label="Version">{data.version}</TechRow>
            <TechRow label="Data set">{data.dataset}</TechRow>
            <TechRow label="Node.js">{data.node}</TechRow>
            <TechRow label="Platform">{data.platform}</TechRow>
            <TechRow label="Uptime">{formatUptime(data.uptimeSeconds)}</TechRow>
            <TechRow label="Memory (RSS / heap)">{data.memory.rssMb} MB / {data.memory.heapMb} MB</TechRow>
            <TechRow label="Signed-in account ID">{data.actorId} ({data.role})</TechRow>
          </dl>
          <div className="eyebrow mb-1.5 mt-4">Service checks (server wording)</div>
          <dl className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-1">
            {data.checks.map((check) => <TechRow key={check.name} label={check.name}>{check.status} · {check.detail}</TechRow>)}
            {health && <TechRow label="WhatsApp (Meta)">{health.meta.state}{health.meta.message ? ` · ${health.meta.message}` : ''}</TechRow>}
          </dl>
        </div>
        <div>
          <div className="eyebrow mb-1.5">Database and storage</div>
          <dl className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-1">
            <TechRow label="Database">{data.database.engine} · {data.database.mode}</TechRow>
            <TechRow label="Database file">{formatBytes(data.database.fileSizeBytes)}</TechRow>
            {storage && <TechRow label="Storage driver">{storage.driver}</TechRow>}
            {storage?.cloud && <TechRow label="Bucket">{storage.bucket} · {storage.endpointHost}{storage.region ? ` · ${storage.region}` : ''}</TechRow>}
            {storage?.cloud && <TechRow label="Key prefix">{storage.prefix}/</TechRow>}
            {storage && <TechRow label="Files in database (BLOB)">{storage.attachments.local.count} · {formatBytes(storage.attachments.local.bytes)}</TechRow>}
            {storage && <TechRow label="Files in object storage">{storage.attachments.cloud.count} · {formatBytes(storage.attachments.cloud.bytes)}</TechRow>}
            {storage && <TechRow label="Backups kept">{storage.backupKeep}</TechRow>}
            <TechRow label="Biggie AI">{data.ai ? `${data.ai.label} (${data.ai.provider}${data.ai.model ? ` · ${data.ai.model}` : ''})` : 'unknown'}</TechRow>
          </dl>
          <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-ink-3">
            <li>Locally the API listens on 127.0.0.1 (this computer only).</li>
            <li>Backups use SQLite VACUUM INTO, so each copy is consistent even while people are working.</li>
            {!storage?.cloud && <li>Uploaded files are stored as SQLite BLOBs. Set SENTRAVA_STORAGE_DRIVER=s3 (with a free S3/R2 bucket) to keep files and backups in the cloud.</li>}
            {!data.ai?.configured && <li>Biggie uses the built-in engine. Set DEEPSEEK_API_KEY on the server to use DeepSeek through the server proxy; the key never reaches the browser.</li>}
          </ul>
        </div>
      </div>
    </details>
  )
}

export function SystemHealthPage() {
  const { projectId, context } = useApp()
  const systemQuery = useQuery({ queryKey: ['system', projectId], queryFn: ({ signal }) => getSystem(signal), refetchInterval: 20000 })
  // Same cache as the WhatsApp Centre, so both pages agree on the connection.
  const healthQuery = useQuery({ queryKey: ['whatsapp-health'], queryFn: ({ signal }) => getWhatsAppHealth(signal), staleTime: 60_000, refetchInterval: 5 * 60_000, retry: 1 })
  const data = systemQuery.data
  const health = healthQuery.data

  const header = (
    <PageHeader
      eyebrow="Administration"
      title="System Health"
      description="Is everything working? This page checks the app, its data and connected services, and refreshes every 20 seconds."
      actions={
        data ? <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={systemQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void systemQuery.refetch(); void healthQuery.refetch() }} disabled={systemQuery.isFetching}>Refresh now</Button> : undefined
      }
    />
  )

  if (systemQuery.isLoading && !data) {
    return (
      <div className="space-y-5">
        {header}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[...Array(4)].map((_, index) => <div key={index} className="surface p-4"><Skeleton className="h-3 w-24" /><Skeleton className="mt-3 h-7 w-20" /><Skeleton className="mt-2 h-2.5 w-32" /></div>)}</div>
        <div className="grid gap-4 lg:grid-cols-2"><div className="surface h-72 p-5"><Skeleton className="h-4 w-40" /><div className="mt-4 space-y-3">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-12 rounded-xl" />)}</div></div><div className="surface h-72 p-5"><Skeleton className="h-4 w-40" /><div className="mt-4 space-y-3">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-12 rounded-xl" />)}</div></div></div>
      </div>
    )
  }
  if (systemQuery.isError || !data) {
    return (
      <div className="space-y-5">
        {header}
        <ErrorState message={(systemQuery.error as Error)?.message ?? 'System health could not be loaded.'} onRetry={() => { void systemQuery.refetch() }} />
      </div>
    )
  }

  const serverOk = data.status === 'operational' && data.checks.every((check) => check.status === 'operational')
  const whatsapp = whatsappCheck(health, healthQuery.isLoading)
  const whatsappDown = whatsapp?.tone === 'critical' || whatsapp?.tone === 'warning'
  const overall: { tone: Tone; label: string; message: string } = !serverOk
    ? { tone: 'critical', label: 'Some services are not working', message: 'One or more parts of the app reported a problem. See the checks below.' }
    : whatsappDown
      ? health?.meta.state === 'token_invalid'
        ? { tone: 'warning', label: 'Needs attention: WhatsApp is disconnected', message: 'Everything else is working. The WhatsApp access has expired, so WhatsApp messages can’t be sent or received. Create a new access token in Meta and put it in the settings file.' }
        : { tone: 'warning', label: 'Needs attention: WhatsApp could not be reached', message: 'Everything else is working. WhatsApp (Meta) did not answer the last check; it may come back by itself.' }
      : { tone: 'success', label: 'All systems working', message: 'The app, database and connected services are all working normally.' }

  const checks: CheckRow[] = [
    ...data.checks.map((check) => {
      const ok = check.status === 'operational'
      const friendly = friendlyCheck(check, data)
      return { key: check.name, name: friendly.name, detail: ok ? friendly.detail : check.detail, tone: (ok ? 'success' : 'warning') as Tone, badge: ok ? 'Working' : 'Problem', icon: ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} /> }
    }),
    ...(whatsapp ? [whatsapp] : []),
  ]
  const attentionCount = checks.filter((check) => check.tone === 'critical' || check.tone === 'warning').length

  const auditEntries = data.stats.workflowEvents + (data.stats.activity ?? 0)
  const statCards = [
    { label: 'Projects', value: data.stats.projects, icon: Server, hint: 'Sites in this workspace' },
    { label: 'Records', value: data.stats.records, icon: Database, hint: 'Across all registers' },
    {
      label: 'Audit trail', value: auditEntries, icon: ShieldCheck,
      hint: data.stats.activity === undefined ? 'Record status changes' : `${data.stats.workflowEvents.toLocaleString('en-IN')} status change${data.stats.workflowEvents === 1 ? '' : 's'} · ${data.stats.activity.toLocaleString('en-IN')} other action${data.stats.activity === 1 ? '' : 's'}`,
    },
    { label: 'Gate events', value: data.stats.gateEvents, icon: Activity, hint: 'Entries, exits & refusals' },
    { label: 'Biggie chats', value: data.stats.conversations, icon: Sparkles, hint: 'Saved conversations' },
    { label: 'Notifications', value: data.stats.notifications, icon: CheckCircle2, hint: 'Alerts from live records' },
  ]

  // A real signed-in person has a name; the local test account (no sign-in) is shown by role only.
  const signedInAs = context?.user?.name ?? null
  const whoAmI = signedInAs ? `${signedInAs} · ${roleLabel(data.role)}` : roleLabel(data.role)
  const actorLabel = (event: AuditEvent) => {
    if (event.actorId === data.actorId || event.actorId === context?.actorId) return signedInAs ? `${signedInAs} (you)` : 'you'
    if (!event.actorId || UUID.test(event.actorId) || event.actorId === 'local-developer') {
      const role = roleLabel(event.actorRole)
      return `${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role}`
    }
    return `${event.actorId} · ${roleLabel(event.actorRole)}`
  }
  const storage = data.storage
  const glow = overall.tone === 'success' ? 'color-mix(in srgb, var(--gold-bright) 40%, transparent)' : overall.tone === 'warning' ? 'color-mix(in srgb, var(--warning) 28%, transparent)' : 'color-mix(in srgb, var(--critical) 26%, transparent)'

  return (
    <div className="space-y-5">
      {header}

      {/* Hero status */}
      <section className="hero-band relative overflow-hidden rounded-[1.35rem] border border-line p-5 text-ink shadow-[var(--shadow-card)] sm:p-6" role={overall.tone === 'success' ? undefined : 'status'}>
        <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-50" />
        <div className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full" style={{ background: `radial-gradient(circle, ${glow}, transparent 64%)` }} />
        <div className="relative flex flex-wrap items-start gap-4">
          <span className={cn('grid size-11 shrink-0 place-items-center rounded-2xl border sm:size-14', toneBox[overall.tone])}>
            {overall.tone === 'success' ? <CheckCircle2 size={24} /> : overall.tone === 'warning' ? <AlertTriangle size={24} /> : <XCircle size={24} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className={cn('text-[11px] font-extrabold uppercase tracking-[0.16em]', overall.tone === 'success' ? 'text-success' : overall.tone === 'warning' ? 'text-warning' : 'text-critical')}>{overall.label}</div>
            <h2 className="mt-1 font-display text-[22px] font-semibold tracking-tight text-ink sm:text-[26px]">SENTRAVA · version {data.version}</h2>
            <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-ink-2">{overall.message} Running since {formatDateTime(data.startedAt)} ({formatRelative(data.startedAt)}).</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 text-[11px] font-bold text-ink-2 backdrop-blur">Up for {formatUptime(data.uptimeSeconds)}</span>
              <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 text-[11px] font-bold text-ink-2 backdrop-blur">Signed in as {whoAmI}</span>
              <span className="rounded-lg border border-gold-bright/35 bg-gold-soft px-2.5 py-1 text-[11px] font-bold text-gold backdrop-blur">Biggie · {data.ai?.configured ? 'online AI' : 'built-in answers'}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Service checks + data */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className="surface p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Service checks</div>
              <h2 className="mt-0.5 font-display text-[15px] font-semibold tracking-tight text-ink">What’s running</h2>
            </div>
            <Badge tone={attentionCount ? 'warning' : 'success'} dot>{attentionCount ? `${attentionCount} need${attentionCount === 1 ? 's' : ''} attention` : 'All working'}</Badge>
          </div>
          <ul className="space-y-2">
            {checks.map((check) => (
              <li key={check.key} className="flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2/40 px-3.5 py-3">
                <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg border', toneBox[check.tone])}>{check.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-bold text-ink">{check.name}</div>
                  <div className="text-[11.5px] leading-snug text-ink-3">{check.detail}</div>
                </div>
                <Badge tone={check.tone} dot>{check.badge}</Badge>
              </li>
            ))}
          </ul>
        </section>

        <section className="surface p-4 sm:p-5">
          <div className="eyebrow">Data</div>
          <h2 className="mt-0.5 font-display text-[15px] font-semibold tracking-tight text-ink">Records and files</h2>
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-line-soft bg-surface-2/40 p-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-info/25 bg-info-soft text-info"><Database size={15} /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-bold text-ink">Database</div>
                  <div className="text-[11.5px] text-ink-3">All records, users and history, saved on the server</div>
                </div>
                <span className="font-mono text-[12px] font-bold text-ink">{formatBytes(data.database.fileSizeBytes)}</span>
              </div>
            </div>
            <div className="rounded-xl border border-line-soft bg-surface-2/40 p-3.5">
              <div className="flex items-start gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-info/25 bg-info-soft text-info"><Cloud size={15} /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-bold text-ink">{storage?.cloud ? 'Uploaded files · in the cloud' : 'Uploaded files · on the server'}</div>
                  <div className="text-[11.5px] leading-relaxed text-ink-3">
                    {storage?.cloud
                      ? <>Photos and documents are kept in the cloud folder <span className="font-semibold text-ink-2">{storage.bucket}</span>.</>
                      : 'Photos and documents are kept with the database on the server. IT can move them to cloud storage.'}
                  </div>
                  {storage ? (
                    <div className="mt-1 text-[11.5px] font-semibold text-ink-2">
                      {storage.attachments.local.count} file{storage.attachments.local.count === 1 ? '' : 's'} on the server ({formatBytes(storage.attachments.local.bytes)})
                      {storage.cloud || storage.attachments.cloud.count > 0 ? ` · ${storage.attachments.cloud.count} in the cloud (${formatBytes(storage.attachments.cloud.bytes)})` : ''}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2.5">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-ink-3"><Clock3 size={11} />Running since</div>
                <div className="mt-1 text-[12.5px] font-semibold text-ink">{formatDateTime(data.startedAt)}</div>
              </div>
              <div className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2.5">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-ink-3"><Users size={11} />Signed in as</div>
                <div className="mt-1 truncate text-[12.5px] font-semibold text-ink">{whoAmI}</div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Database backups (administrators only — the API returns 403 for other roles) */}
      {context?.isAdmin ? <BackupsPanel /> : null}

      {/* Stats */}
      <section>
        <div className="eyebrow mb-2.5">Totals</div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          {statCards.map((stat) => {
            const Icon = stat.icon
            return (
              <div key={stat.label} className="surface p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-ink-3">{stat.label}</span>
                  <Icon size={14} className="text-gold" />
                </div>
                <div className="mt-1.5 font-display text-[24px] font-semibold leading-none tracking-tight text-ink">{stat.value.toLocaleString('en-IN')}</div>
                <div className="mt-1.5 text-[11px] leading-snug text-ink-2">{stat.hint}</div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Recent events */}
      <section className="surface overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
          <div>
            <div className="eyebrow">Recent activity</div>
            <h2 className="mt-0.5 font-display text-[15px] font-semibold tracking-tight text-ink">Latest changes</h2>
          </div>
          <span className="text-[11px] text-ink-3">Last {data.recentEvents.length}</span>
        </div>
        {data.recentEvents.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12.5px] text-ink-2">Nothing has happened in this project yet.</div>
        ) : (
          <ul className="divide-y divide-line-soft">
            {data.recentEvents.map((event) => {
              const code = event.recordCode && !UUID.test(event.recordCode) ? event.recordCode : null
              const name = event.recordName && !UUID.test(event.recordName) ? tidyDetail(event.recordName) : event.recordId ? 'a record' : null
              const reason = event.reason && event.reason !== event.recordName ? tidyDetail(event.reason) : null
              const area = event.source === 'activity' ? moduleLabel(event.module) : null
              return (
                <li key={event.id} className="flex items-start gap-2.5 px-4 py-3 sm:px-5">
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2"><Activity size={14} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px]">
                      <span className="font-bold text-ink">{actionLabel(event.action)}</span>
                      {area && <Badge tone="neutral">{area}</Badge>}
                      {code && <span className="font-mono text-[11px] font-bold text-gold">{code}</span>}
                      {name && <span className="min-w-0 break-words text-ink-2"><span className="hidden sm:inline">· </span>{name}</span>}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-ink-3">
                      <span>by {actorLabel(event)}</span>
                      {event.fromStatus && event.toStatus && <span>· {event.fromStatus} → {event.toStatus}</span>}
                      {reason && <span className="min-w-0 break-words">· {reason}</span>}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-3" title={formatDateTime(event.createdAt)}>{formatRelative(event.createdAt)}</span>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <TechnicalDetails data={data} health={health} />
    </div>
  )
}
