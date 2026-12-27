import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Database, DatabaseBackup, Download, ShieldCheck, Timer } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { createBackup, downloadBackup, getBackups, getSystem, getWhatsAppHealth } from '../lib/api'
import type { DatabaseBackupInfo, DatabaseBackupList, SystemInfo, WhatsAppHealth } from '../lib/types'
import { formatDateTime, formatRelative, type Tone } from '../lib/utils'
import { Badge, Button, PageHeader, Panel, RefreshButton } from '../components/ui/primitives'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

/** How long the server has been up, to the minute: the page checks again every 20 seconds, and seconds would only flicker. */
function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return minutes > 0 ? `${minutes} min` : 'Under 1 min'
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`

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

/** Server and cloud copies as one list, newest first (a copy in both places shows once, as in the cloud). */
function mergeBackups(data: DatabaseBackupList | undefined): DatabaseBackupInfo[] {
  if (!data) return []
  const merged = new Map<string, DatabaseBackupInfo>()
  for (const item of data.local) merged.set(item.fileName, { ...item })
  for (const item of data.cloud) merged.set(item.fileName, { ...item, location: 'cloud', uploaded: true })
  return [...merged.values()].sort((a, b) => {
    const left = backupNameOrder(a.fileName)
    const right = backupNameOrder(b.fileName)
    if (left.stamp !== right.stamp) return right.stamp.localeCompare(left.stamp)
    return right.suffix - left.suffix
  })
}

function useBackupsQuery(enabled: boolean) {
  return useQuery({ queryKey: ['system-backups'], queryFn: ({ signal }) => getBackups(signal), refetchInterval: 60000, retry: false, enabled })
}

function BackupsPanel({ query }: { query: ReturnType<typeof useBackupsQuery> }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const backupMutation = useMutation({
    mutationFn: createBackup,
    onSuccess: ({ backup }) => {
      toast.success(backup.uploaded ? 'Backup made and saved to the cloud' : 'Backup made')
      void queryClient.invalidateQueries({ queryKey: ['system-backups'] })
      void queryClient.invalidateQueries({ queryKey: ['system'] })
    },
    onError: (error) => {
      toast.error('Backup not made', (error as Error).message)
      void queryClient.invalidateQueries({ queryKey: ['system-backups'] })
    },
  })
  const data = query.data
  const rows = mergeBackups(data)
  const handleDownload = async (fileName: string) => {
    try {
      await downloadBackup(fileName)
    } catch (error) {
      toast.error('Backup not downloaded', (error as Error).message)
    }
  }
  return (
    <Panel
      title="Database backups"
      flush
      action={
        // The first backup is the one thing to do here; after that it is a routine action.
        <Button variant={data && rows.length === 0 ? 'primary' : 'secondary'} size="sm" className="h-10" loading={backupMutation.isPending} disabled={!data} onClick={() => backupMutation.mutate()}>Make a backup</Button>
      }
    >
      {data?.warning ? <div className="px-4 pt-3 sm:px-5"><InlineAlert tone="warning">{data.warning}</InlineAlert></div> : null}
      {query.isError && !data ? (
        <div className="p-4"><ErrorState compact message={(query.error as Error)?.message ?? 'Backups could not be loaded.'} onRetry={() => { void query.refetch() }} /></div>
      ) : !data ? (
        <div className="space-y-2 p-4 sm:px-5">{[...Array(2)].map((_, index) => <Skeleton key={index} className="h-10" />)}</div>
      ) : rows.length === 0 ? (
        <p className="px-4 py-4 text-ui text-ink-2 sm:px-5">No backups yet.</p>
      ) : (
        <ul className="divide-y divide-line-soft">
          {rows.map((item) => {
            const when = item.modifiedAt ?? item.createdAt
            return (
              <li key={item.fileName} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 pl-4 pr-2 sm:pl-5 sm:pr-3">
                <div className="min-w-0 flex-1 basis-40" title={item.fileName}>
                  <span className="text-ui font-semibold text-ink">{when ? formatDateTime(when) : item.fileName}</span>
                  <span className="tabular ml-2 whitespace-nowrap text-label text-ink-3">{formatBytes(item.sizeBytes)}</span>
                </div>
                {data.cloudConfigured && <Badge tone={item.location === 'cloud' ? 'success' : 'neutral'}>{item.location === 'cloud' ? 'In the cloud' : 'On the server only'}</Badge>}
                <Button variant="ghost" size="sm" className="h-10" icon={<Download size={15} />} onClick={() => { void handleDownload(item.fileName) }} aria-label={`Download the backup from ${when ? formatDateTime(when) : item.fileName}`}>Download</Button>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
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

/** Server details for whoever runs it: folded away so the page reads plainly for site staff. */
function TechnicalDetails({ data, health }: { data: SystemInfo; health?: WhatsAppHealth }) {
  const storage = data.storage
  return (
    <details className="group surface overflow-hidden @container">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 -outline-offset-2 transition-colors hover:bg-surface-2 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 text-ui font-semibold text-ink-2 group-hover:text-ink group-open:text-ink">For your IT person</span>
        <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="grid gap-x-10 gap-y-5 border-t border-line-soft px-4 py-4 sm:px-5 @3xl:grid-cols-2">
        <div>
          <h3 className="text-ui font-semibold text-ink">Server</h3>
          <dl className="mt-1">
            <TechRow label="Version">{data.version}</TechRow>
            <TechRow label="Started">{formatDateTime(data.startedAt)}</TechRow>
            <TechRow label="Data set">{data.dataset}</TechRow>
            <TechRow label="Node.js">{data.node}</TechRow>
            <TechRow label="Platform">{data.platform}</TechRow>
            <TechRow label="Memory (RSS / heap)">{data.memory.rssMb} MB / {data.memory.heapMb} MB</TechRow>
            <TechRow label="Signed-in account ID">{data.actorId} ({data.role})</TechRow>
          </dl>
          <h3 className="mt-4 text-ui font-semibold text-ink">Service checks (server wording)</h3>
          <dl className="mt-1">
            {data.checks.map((check) => <TechRow key={check.name} label={check.name}>{check.status}, {check.detail}</TechRow>)}
            {health && <TechRow label="WhatsApp (Meta)">{health.meta.state}{health.meta.message ? `, ${health.meta.message}` : ''}</TechRow>}
          </dl>
        </div>
        <div>
          <h3 className="text-ui font-semibold text-ink">Database and storage</h3>
          <dl className="mt-1">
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
            <li>A backup is a full copy of every record, user and history entry. It uses SQLite VACUUM INTO, so each copy is consistent even while people are working.</li>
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
  // Database backups are for administrators only (the API refuses other roles).
  const isAdmin = Boolean(context?.isAdmin)
  const backupsQuery = useBackupsQuery(isAdmin)
  const latestBackup = useMemo(() => mergeBackups(backupsQuery.data)[0], [backupsQuery.data])
  const data = systemQuery.data
  const health = healthQuery.data
  const refresh = () => { void systemQuery.refetch(); void healthQuery.refetch(); if (isAdmin) void backupsQuery.refetch() }

  const header = <PageHeader title="System health" actions={<RefreshButton onClick={refresh} busy={systemQuery.isFetching} label="Check again" />} />

  if (systemQuery.isLoading && !data) {
    return (
      <div className="space-y-6">
        {header}
        <KpiStrip loading items={[]} />
        <div className="grid items-start gap-5 lg:grid-cols-2">
          {[...Array(2)].map((_, index) => (
            <div key={index} className="surface space-y-2.5 p-5"><Skeleton className="h-5 w-40" />{[...Array(4)].map((__, row) => <Skeleton key={row} className="h-9" />)}</div>
          ))}
        </div>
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
  // What the trouble means for the site; the service's own row below says what to do about it.
  const alert: { tone: 'critical' | 'warning'; text: string } | null = !serverOk
    ? { tone: 'critical', text: 'Part of the app is not working. The list below shows which.' }
    : whatsappDown
      ? health?.meta.state === 'token_invalid'
        ? { tone: 'warning', text: 'WhatsApp is disconnected: messages can’t be sent or received. Everything else is working.' }
        : { tone: 'warning', text: 'WhatsApp could not be reached at the last check. Everything else is working.' }
      : null

  const checks: CheckRow[] = [
    ...data.checks.map((check) => {
      const ok = check.status === 'operational'
      const friendly = friendlyCheck(check, data)
      return { key: check.name, name: friendly.name, detail: ok ? friendly.detail : check.detail, tone: (ok ? 'success' : 'critical') as Tone, badge: ok ? 'Working' : 'Not working' }
    }),
    ...(whatsapp ? [whatsapp] : []),
  ]
  // Services that are switched on (a service that is not set up yet is neither working nor broken).
  const inUse = checks.filter((check) => check.tone !== 'neutral')
  const working = inUse.filter((check) => check.tone === 'success').length
  const storage = data.storage

  const backupWhen = latestBackup ? latestBackup.modifiedAt ?? latestBackup.createdAt : undefined
  const backupAgeDays = backupWhen ? (Date.now() - new Date(backupWhen).getTime()) / 86_400_000 : Infinity
  const kpis: KpiItem[] = [
    { id: 'services', label: 'Services working', value: working, unit: `of ${inUse.length}`, icon: ShieldCheck, tone: !serverOk ? 'critical' : whatsappDown ? 'warning' : 'success' },
    { id: 'uptime', label: 'Running for', value: formatUptime(data.uptimeSeconds), icon: Timer, tone: 'violet' },
    { id: 'database', label: 'Database size', value: formatBytes(data.database.fileSizeBytes), icon: Database, tone: 'violet' },
    ...(isAdmin ? [{
      id: 'backup', label: 'Last backup',
      value: backupsQuery.data ? (backupWhen ? formatRelative(backupWhen).replace(/^[a-z]/, (letter) => letter.toUpperCase()) : 'None yet') : backupsQuery.isError ? 'Unknown' : '—',
      icon: DatabaseBackup,
      tone: (!backupsQuery.data ? 'neutral' : backupAgeDays > 7 ? 'warning' : 'success') as Tone,
    } satisfies KpiItem] : []),
  ]

  const totals = [
    { label: 'Projects', value: data.stats.projects },
    { label: 'Records', value: data.stats.records },
    { label: 'User accounts', value: data.stats.users ?? 0 },
    { label: 'Gate entries', value: data.stats.gateEvents },
    { label: 'Biggie chats', value: data.stats.conversations },
    { label: 'Notifications', value: data.stats.notifications },
    { label: 'WhatsApp messages', value: data.stats.whatsappMessages ?? 0 },
    { label: 'Audit entries', value: data.stats.workflowEvents + (data.stats.activity ?? 0) },
  ].filter((item) => item.value > 0)

  const filesOnServer = storage ? `${plural(storage.attachments.local.count, 'file')} (${formatBytes(storage.attachments.local.bytes)})` : ''
  const filesInCloud = storage ? `${plural(storage.attachments.cloud.count, 'file')} (${formatBytes(storage.attachments.cloud.bytes)})` : ''

  const running = (
    <Panel title="What’s running" flush>
      <ul className="divide-y divide-line-soft">
        {checks.map((check) => {
          const trouble = check.tone === 'critical' || check.tone === 'warning'
          return (
            <li key={check.key} className="flex items-start gap-3 px-4 py-2.5 sm:px-5">
              <div className="min-w-0 flex-1">
                <div className="text-ui font-semibold text-ink">{check.name}</div>
                {trouble && <div className="mt-0.5 text-label leading-snug text-ink-2">{check.detail}</div>}
              </div>
              <Badge tone={check.tone} className="shrink-0">{check.badge}</Badge>
            </li>
          )
        })}
      </ul>
    </Panel>
  )

  const records = (
    <Panel title="Records and files">
      <dl className="grid grid-cols-2 gap-x-8 gap-y-3 @md:flex @md:flex-wrap">
        {totals.map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="text-meta font-semibold text-ink-3">{item.label}</dt>
            <dd className="tabular font-display text-title font-bold leading-tight text-ink">{item.value.toLocaleString('en-IN')}</dd>
          </div>
        ))}
      </dl>
      {storage && (
        <p className="mt-4 border-t border-line-soft pt-3 text-label leading-relaxed text-ink-2">
          {storage.cloud
            ? <>Uploaded files are kept in the cloud folder <span className="font-semibold text-ink">{storage.bucket}</span>: {filesInCloud}{storage.attachments.local.count > 0 ? `, and ${filesOnServer} still on the server` : ''}.</>
            : <>Uploaded files are kept with the database on the server: {filesOnServer}.</>}
        </p>
      )}
    </Panel>
  )

  return (
    <div className="space-y-6">
      {header}

      <KpiStrip label="System figures" items={kpis} />

      {alert && <InlineAlert tone={alert.tone}>{alert.text}</InlineAlert>}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        {running}
        {isAdmin ? <BackupsPanel query={backupsQuery} /> : <div className="@container">{records}</div>}
      </div>

      {isAdmin && <div className="@container">{records}</div>}

      <TechnicalDetails data={data} health={health} />
    </div>
  )
}
