import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, CheckCircle2, ChevronDown, CloudUpload, Database, Download, RefreshCw, Server, ShieldCheck, Sparkles, Wrench } from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { createBackup, downloadBackup, getBackups, getSystem, getWhatsAppHealth } from '../lib/api'
import type { AuditEvent, DatabaseBackupInfo, SystemInfo, WhatsAppHealth } from '../lib/types'
import { formatDateTime, formatRelative, humanizeAction, roleLabel, titleCase, type Tone } from '../lib/utils'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { KpiCard } from '../components/ui/kpi-card'
import { ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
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
    case 'Biggie engine': return { name: 'Biggie assistant', detail: data.ai?.configured ? (data.ai.provider === 'ollama' ? 'Built-in answers, worded by the AI model on this computer' : 'Built-in answers, worded by an online AI model') : 'Built-in answers and safety knowledge (no online AI)' }
    case 'Gate scanner bridge': return { name: 'Gate scanner', detail: 'QR scan by camera or typed code is available' }
    default: return { name: check.name, detail: check.detail }
  }
}

interface CheckRow { key: string; name: string; detail: string; tone: Tone; badge: string }

function whatsappCheck(health: WhatsAppHealth | undefined, loading: boolean): CheckRow | null {
  const base = { key: 'whatsapp', name: 'WhatsApp' }
  if (!health) return loading ? { ...base, detail: 'Checking the connection.', tone: 'neutral', badge: 'Checking' } : null
  switch (health.meta.state) {
    case 'ok': return { ...base, detail: health.meta.number ? `Connected, sending as ${health.meta.number}` : 'Connected', tone: 'success', badge: 'Working' }
    case 'token_invalid': return { ...base, detail: 'Access has expired. Create a new access token in Meta and put it in the settings file.', tone: 'critical', badge: 'Not working' }
    case 'unconfigured': return { ...base, detail: 'WhatsApp is not connected to this site yet.', tone: 'neutral', badge: 'Not set up' }
    default: return { ...base, detail: 'WhatsApp (Meta) could not be reached just now.', tone: 'warning', badge: 'Needs attention' }
  }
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
        `${formatBytes(backup.sizeBytes)}, ${backup.fileName}`,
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
          <h2 className="font-display text-title font-semibold text-ink">Database backups</h2>
          <p className="mt-1 max-w-[70ch] text-ui leading-relaxed text-ink-2">
            A backup is a full copy of every record, user and history entry at that moment.
            {data?.cloudConfigured
              ? ' Each copy is kept on the server and also uploaded to cloud storage. Older copies are removed automatically.'
              : ' Copies are kept on the server only. IT can connect cloud storage so copies are also kept off-site.'}
          </p>
        </div>
        <Button variant="primary" icon={<CloudUpload size={15} />} onClick={() => backupMutation.mutate()} disabled={backupMutation.isPending}>
          {backupMutation.isPending ? 'Backing up…' : buttonLabel}
        </Button>
      </div>
      {data?.warning ? (
        <div className="mb-3"><InlineAlert tone="warning">{data.warning}</InlineAlert></div>
      ) : null}
      {backupsQuery.isError && !data ? (
        <ErrorState message={(backupsQuery.error as Error)?.message ?? 'Backups could not be loaded.'} onRetry={() => { void backupsQuery.refetch() }} />
      ) : !data ? (
        <div className="space-y-2">{[...Array(2)].map((_, index) => <Skeleton key={index} className="h-12" />)}</div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface-2 px-4 py-6 text-center text-ui text-ink-2">
          No backups yet. Use “{buttonLabel}” to make the first one.
        </div>
      ) : (
        <ul className="divide-y divide-line-soft border-y border-line-soft">
          {rows.map((item) => {
            const when = item.modifiedAt ?? item.createdAt
            return (
              <li key={item.fileName} className="flex flex-wrap items-center gap-2.5 py-3">
                <Database size={16} className="shrink-0 text-ink-3" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ui font-bold text-ink">{when ? formatDateTime(when) : 'Backup'}</div>
                  <div className="truncate text-label text-ink-2" title={item.fileName}>{formatBytes(item.sizeBytes)}, {item.fileName}</div>
                </div>
                <Badge tone={item.location === 'cloud' ? 'success' : 'neutral'}>{item.location === 'cloud' ? 'In the cloud' : 'On the server only'}</Badge>
                <Button variant="secondary" icon={<Download size={15} />} onClick={() => { void handleDownload(item.fileName) }}>Download</Button>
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
      <dt className="text-label text-ink-2">{label}</dt>
      <dd className="min-w-0 break-all text-right text-label font-semibold text-ink">{children}</dd>
    </div>
  )
}

/** Server details for whoever runs it: hidden by default so the page reads plainly for site staff. */
function TechnicalDetails({ data, health }: { data: SystemInfo; health?: WhatsAppHealth }) {
  const storage = data.storage
  return (
    <details className="surface group overflow-hidden">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2.5 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <Wrench size={16} className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1">
          <span className="block text-body font-bold text-ink">For your IT person</span>
          <span className="block text-label text-ink-2">Server, database, memory and service settings. Site staff don’t need this.</span>
        </span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4 border-t border-line-soft p-4 sm:p-5 lg:grid-cols-2">
        <div>
          <h3 className="mb-1.5 text-ui font-semibold text-ink">Server</h3>
          <dl className="rounded-md bg-surface-2 px-3 py-1">
            <TechRow label="Version">{data.version}</TechRow>
            <TechRow label="Data set">{data.dataset}</TechRow>
            <TechRow label="Node.js">{data.node}</TechRow>
            <TechRow label="Platform">{data.platform}</TechRow>
            <TechRow label="Uptime">{formatUptime(data.uptimeSeconds)}</TechRow>
            <TechRow label="Memory (RSS / heap)">{data.memory.rssMb} MB / {data.memory.heapMb} MB</TechRow>
            <TechRow label="Signed-in account ID">{data.actorId} ({data.role})</TechRow>
          </dl>
          <h3 className="mb-1.5 mt-4 text-ui font-semibold text-ink">Service checks (server wording)</h3>
          <dl className="rounded-md bg-surface-2 px-3 py-1">
            {data.checks.map((check) => <TechRow key={check.name} label={check.name}>{check.status}, {check.detail}</TechRow>)}
            {health && <TechRow label="WhatsApp (Meta)">{health.meta.state}{health.meta.message ? `, ${health.meta.message}` : ''}</TechRow>}
          </dl>
        </div>
        <div>
          <h3 className="mb-1.5 text-ui font-semibold text-ink">Database and storage</h3>
          <dl className="rounded-md bg-surface-2 px-3 py-1">
            <TechRow label="Database">{data.database.engine}, {data.database.mode}</TechRow>
            <TechRow label="Database file">{formatBytes(data.database.fileSizeBytes)}</TechRow>
            {storage && <TechRow label="Storage driver">{storage.driver}</TechRow>}
            {storage?.cloud && <TechRow label="Bucket">{storage.bucket}, {storage.endpointHost}{storage.region ? `, ${storage.region}` : ''}</TechRow>}
            {storage?.cloud && <TechRow label="Key prefix">{storage.prefix}/</TechRow>}
            {storage && <TechRow label="Files in database (BLOB)">{storage.attachments.local.count}, {formatBytes(storage.attachments.local.bytes)}</TechRow>}
            {storage && <TechRow label="Files in object storage">{storage.attachments.cloud.count}, {formatBytes(storage.attachments.cloud.bytes)}</TechRow>}
            {storage && <TechRow label="Backups kept">{storage.backupKeep}</TechRow>}
            <TechRow label="Biggie AI">{data.ai ? `${data.ai.label} (${data.ai.provider}${data.ai.model ? `, ${data.ai.model}` : ''})` : 'unknown'}</TechRow>
          </dl>
          <ul className="mt-3 list-disc space-y-1 pl-4 text-label leading-relaxed text-ink-2">
            <li>Locally the API listens on 127.0.0.1 (this computer only).</li>
            <li>Backups use SQLite VACUUM INTO, so each copy is consistent even while people are working.</li>
            {!storage?.cloud && <li>Uploaded files are stored as SQLite BLOBs. Set SENTRAVA_STORAGE_DRIVER=s3 (with a free S3/R2 bucket) to keep files and backups in the cloud.</li>}
            {!data.ai?.configured && <li>Biggie uses the built-in engine. To let a model word his checked answers, set DEEPSEEK_API_KEY, or SENTRAVA_AI_BASE_URL and SENTRAVA_AI_MODEL, on the server; keys never reach the browser.</li>}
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
      title="System health"
      description="Is everything working? This page checks the app, its data and connected services, and refreshes every 20 seconds."
      actions={
        data ? <Button variant="secondary" icon={<RefreshCw size={15} className={systemQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void systemQuery.refetch(); void healthQuery.refetch() }} disabled={systemQuery.isFetching}>Refresh now</Button> : undefined
      }
    />
  )

  if (systemQuery.isLoading && !data) {
    return (
      <div className="space-y-6">
        {header}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[...Array(4)].map((_, index) => <div key={index} className="surface p-4"><Skeleton className="h-3 w-24" /><Skeleton className="mt-3 h-7 w-20" /><Skeleton className="mt-2 h-2.5 w-32" /></div>)}</div>
        <div className="grid gap-4 lg:grid-cols-2"><div className="surface h-72 p-5"><Skeleton className="h-4 w-40" /><div className="mt-4 space-y-3">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-12" />)}</div></div><div className="surface h-72 p-5"><Skeleton className="h-4 w-40" /><div className="mt-4 space-y-3">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-12" />)}</div></div></div>
      </div>
    )
  }
  if (systemQuery.isError || !data) {
    return (
      <div className="space-y-6">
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
      return { key: check.name, name: friendly.name, detail: ok ? friendly.detail : check.detail, tone: (ok ? 'success' : 'critical') as Tone, badge: ok ? 'Working' : 'Not working' }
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
      hint: data.stats.activity === undefined ? 'Record status changes' : `${data.stats.workflowEvents.toLocaleString('en-IN')} status change${data.stats.workflowEvents === 1 ? '' : 's'}, ${data.stats.activity.toLocaleString('en-IN')} other action${data.stats.activity === 1 ? '' : 's'}`,
    },
    { label: 'Gate events', value: data.stats.gateEvents, icon: Activity, hint: 'Entries, exits and refusals' },
    { label: 'Biggie chats', value: data.stats.conversations, icon: Sparkles, hint: 'Saved conversations' },
    { label: 'Notifications', value: data.stats.notifications, icon: CheckCircle2, hint: 'Alerts from live records' },
  ]

  // A real signed-in person has a name; the local test account (no sign-in) is shown by role only.
  const signedInAs = context?.user?.name ?? null
  const whoAmI = signedInAs ? `${signedInAs}, ${roleLabel(data.role)}` : `Local admin, ${roleLabel(data.role)}`
  const actorLabel = (event: AuditEvent) => {
    if (event.actorId === data.actorId || event.actorId === context?.actorId) return signedInAs ? `${signedInAs} (you)` : 'you'
    if (!event.actorId || UUID.test(event.actorId) || event.actorId === 'local-developer') {
      const role = roleLabel(event.actorRole)
      return `${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role}`
    }
    return `${event.actorId}, ${roleLabel(event.actorRole)}`
  }
  const storage = data.storage
  return (
    <div className="space-y-6">
      {header}

      {/* Overall state */}
      <section className="surface p-4 sm:p-5" role={overall.tone === 'success' ? undefined : 'status'}>
        <div className="flex items-start gap-3">
          <SignMark tone={overall.tone} size={22} className="mt-1" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-h3 font-semibold leading-tight text-ink">{overall.label}</h2>
            <p className="mt-1 max-w-[70ch] text-body leading-relaxed text-ink-2">{overall.message}</p>
            <p className="mt-2 text-label text-ink-2">SENTRAVA version {data.version}. Running since {formatDateTime(data.startedAt)} ({formatRelative(data.startedAt)}), up for {formatUptime(data.uptimeSeconds)}.</p>
          </div>
        </div>
      </section>

      {/* Service checks + data */}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section className="surface p-4 sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-title font-semibold text-ink">What’s running</h2>
            <span className="text-label text-ink-2">{attentionCount ? `${attentionCount} need${attentionCount === 1 ? 's' : ''} attention` : 'All working'}</span>
          </div>
          <ul className="divide-y divide-line-soft">
            {checks.map((check) => (
              <li key={check.key} className="flex min-h-12 items-start gap-3 py-3">
                <SignMark tone={check.tone} size={14} className="mt-1.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-body font-semibold text-ink">{check.name}</div>
                  <div className="text-label leading-snug text-ink-2">{check.detail}</div>
                </div>
                <span className="shrink-0 text-label font-semibold text-ink">{check.badge}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="surface p-4 sm:p-5">
          <h2 className="font-display text-title font-semibold text-ink">Records and files</h2>
          <div className="mt-2 divide-y divide-line-soft">
            <div className="flex items-start gap-2.5 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-body font-semibold text-ink">Database</div>
                <div className="text-label text-ink-2">All records, users and history, saved on the server</div>
              </div>
              <span className="tabular text-ui font-semibold text-ink">{formatBytes(data.database.fileSizeBytes)}</span>
            </div>
            <div className="py-3">
              <div className="text-body font-semibold text-ink">{storage?.cloud ? 'Uploaded files, in the cloud' : 'Uploaded files, on the server'}</div>
              <div className="text-label leading-relaxed text-ink-2">
                {storage?.cloud
                  ? <>Photos and documents are kept in the cloud folder <span className="font-semibold text-ink">{storage.bucket}</span>.</>
                  : 'Photos and documents are kept with the database on the server. IT can move them to cloud storage.'}
              </div>
              {storage ? (
                <div className="mt-1 text-label font-semibold text-ink">
                  {storage.attachments.local.count} file{storage.attachments.local.count === 1 ? '' : 's'} on the server ({formatBytes(storage.attachments.local.bytes)})
                  {storage.cloud || storage.attachments.cloud.count > 0 ? `, ${storage.attachments.cloud.count} in the cloud (${formatBytes(storage.attachments.cloud.bytes)})` : ''}
                </div>
              ) : null}
            </div>
            <div className="grid gap-3 py-3 sm:grid-cols-2">
              <div>
                <div className="text-meta font-semibold text-ink-3">Running since</div>
                <div className="mt-0.5 text-ui font-semibold text-ink">{formatDateTime(data.startedAt)}</div>
              </div>
              <div className="min-w-0">
                <div className="text-meta font-semibold text-ink-3">{signedInAs ? 'Signed in as' : 'Not signed in, using'}</div>
                <div className="mt-0.5 truncate text-ui font-semibold text-ink">{whoAmI}</div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Database backups (administrators only — the API returns 403 for other roles) */}
      {context?.isAdmin ? <BackupsPanel /> : null}

      {/* Stats */}
      <section>
        <h2 className="mb-3 font-display text-title font-semibold text-ink">Totals</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          {statCards.map((stat) => {
            const Icon = stat.icon
            return <KpiCard key={stat.label} label={stat.label} value={stat.value} icon={<Icon size={16} />} hint={stat.hint} />
          })}
        </div>
      </section>

      {/* Recent events */}
      <section className="surface overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3 sm:px-5">
          <h2 className="font-display text-title font-semibold text-ink">Latest changes</h2>
          <span className="text-label text-ink-2">Last {data.recentEvents.length}</span>
        </div>
        {data.recentEvents.length === 0 ? (
          <div className="px-4 py-8 text-center text-ui text-ink-2">Nothing has happened in this project yet. Changes to records, sign-ins and messages will show here.</div>
        ) : (
          <ul className="divide-y divide-line-soft">
            {data.recentEvents.map((event) => {
              const code = event.recordCode && !UUID.test(event.recordCode) ? event.recordCode : null
              const name = event.recordName && !UUID.test(event.recordName) ? tidyDetail(event.recordName) : event.recordId ? 'a record' : null
              const reason = event.reason && event.reason !== event.recordName ? tidyDetail(event.reason) : null
              const area = event.source === 'activity' ? moduleLabel(event.module) : null
              return (
                <li key={event.id} className="flex items-start gap-2.5 px-4 py-3 sm:px-5">
                  <Activity size={16} className="mt-1 shrink-0 text-ink-3" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-ui">
                      <span className="font-bold text-ink">{actionLabel(event.action)}</span>
                      {area && <Badge tone="neutral">{area}</Badge>}
                      {code && <span className="tabular text-label font-semibold text-ink">{code}</span>}
                      {name && <span className="min-w-0 break-words text-ink-2">{name}</span>}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-label text-ink-2">
                      <span>By {actorLabel(event)}</span>
                      {event.fromStatus && event.toStatus && <span>{event.fromStatus} to {event.toStatus}</span>}
                      {reason && <span className="min-w-0 break-words">{reason}</span>}
                    </div>
                  </div>
                  <span className="shrink-0 text-label text-ink-2" title={formatDateTime(event.createdAt)}>{formatRelative(event.createdAt)}</span>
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
