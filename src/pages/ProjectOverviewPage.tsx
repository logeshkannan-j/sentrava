import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowUpFromLine, CheckCircle2, ClipboardCheck, DoorOpen, Eye, Flame, Layers, LifeBuoy, MapPin, RefreshCw, ShieldCheck, Siren, Users, Wrench,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getOverview } from '../lib/api'
import type { SiteMarker, SiteZone } from '../lib/types'
import { cn, formatRelative, priorityTone, statusTone } from '../lib/utils'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { StatPill } from '../components/ui/tabs'
import { ErrorState, Skeleton } from '../components/ui/states'

type LayerKey = 'zones' | 'permits' | 'observations' | 'incidents' | 'emergency' | 'fire' | 'other'

const LAYER_DEFS: Array<{ id: LayerKey; label: string; color: string; icon: typeof Layers }> = [
  { id: 'zones', label: 'Zones', color: 'var(--chart-slate)', icon: Layers },
  { id: 'permits', label: 'Permits', color: 'var(--chart-gold)', icon: ShieldCheck },
  { id: 'observations', label: 'Observations', color: 'var(--chart-blue)', icon: Eye },
  { id: 'incidents', label: 'Incidents', color: 'var(--chart-red)', icon: AlertTriangle },
  { id: 'emergency', label: 'Assembly & exits', color: 'var(--chart-green)', icon: LifeBuoy },
  { id: 'fire', label: 'Fire equipment', color: 'var(--chart-orange)', icon: Flame },
  { id: 'other', label: 'Other records', color: 'var(--chart-violet)', icon: ClipboardCheck },
]

const DEFAULT_LAYERS: Record<LayerKey, boolean> = { zones: true, permits: true, observations: true, incidents: true, emergency: true, fire: true, other: true }

function markerLayer(type: string): LayerKey {
  if (type === 'permit') return 'permits'
  if (type === 'observation') return 'observations'
  if (type === 'incident') return 'incidents'
  return 'other'
}

function markerColor(type: string): string {
  switch (type) {
    case 'permit': return 'var(--chart-gold)'
    case 'observation': return 'var(--chart-blue)'
    case 'incident': return 'var(--chart-red)'
    case 'equipment': return 'var(--chart-green)'
    case 'inspection': return 'var(--chart-violet)'
    case 'lifting': return 'var(--chart-orange)'
    case 'emergency': return 'var(--chart-green)'
    default: return 'var(--chart-slate)'
  }
}

function MarkerIcon({ type, size = 13 }: { type: string; size?: number }) {
  switch (type) {
    case 'permit': return <ShieldCheck size={size} />
    case 'observation': return <Eye size={size} />
    case 'incident': return <AlertTriangle size={size} />
    case 'equipment': return <Wrench size={size} />
    case 'inspection': return <ClipboardCheck size={size} />
    case 'lifting': return <ArrowUpFromLine size={size} />
    case 'emergency': return <Siren size={size} />
    default: return <ClipboardCheck size={size} />
  }
}

interface SelectedPoint {
  kind: 'gate' | 'emergency' | 'fire' | 'marker'
  id: string
  label: string
  sublabel: string
  status?: string
  type?: string
  recordId?: string
  module?: string
}

export function ProjectOverviewPage() {
  const { projectId, projects, openRecord, navigate, context } = useApp()
  const canUseGate = Boolean(context?.canUseGate)
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>(DEFAULT_LAYERS)
  const [selectedZoneId, setSelectedZoneId] = useState<string>('zone-a')
  const [selectedPoint, setSelectedPoint] = useState<SelectedPoint | null>(null)

  const overviewQuery = useQuery({ queryKey: ['overview', projectId], queryFn: ({ signal }) => getOverview(signal) })
  const data = overviewQuery.data
  const activeProject = projects.find((project) => project.id === projectId)

  const selectedZone = useMemo<SiteZone | null>(() => {
    if (!data) return null
    return data.zones.find((zone) => zone.id === selectedZoneId) ?? data.zones[0] ?? null
  }, [data, selectedZoneId])

  const visibleMarkers = useMemo<SiteMarker[]>(() => {
    if (!data) return []
    return data.markers.filter((marker) => layers[markerLayer(marker.type)])
  }, [data, layers])

  const zoneMarkers = useMemo<SiteMarker[]>(() => {
    if (!data || !selectedZone) return []
    return data.markers.filter((marker) => marker.zoneId === selectedZone.id)
  }, [data, selectedZone])

  const toggleLayer = (key: LayerKey) => setLayers((current) => ({ ...current, [key]: !current[key] }))
  const allOn = LAYER_DEFS.every((layer) => layers[layer.id])

  if (overviewQuery.isLoading && !data) {
    return (
      <div className="space-y-5">
        <PageHeader title="Project overview" description="Site map, zones, permits, incidents and emergency points." />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">{[...Array(6)].map((_, index) => <Skeleton key={index} className="h-16 rounded-lg" />)}</div>
        <div className="grid gap-4 xl:grid-cols-12"><div className="surface p-4 xl:col-span-8"><Skeleton className="h-10 w-full rounded-lg" /><Skeleton className="mt-3 aspect-[16/10] w-full rounded-xl" /></div><div className="surface p-4 xl:col-span-4"><Skeleton className="h-5 w-40" /><div className="mt-4 grid grid-cols-2 gap-2">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-16 rounded-lg" />)}</div></div></div>
      </div>
    )
  }
  if (overviewQuery.isError || !data) {
    return (
      <div className="space-y-5">
        <PageHeader title="Project overview" description="Site map, zones, permits, incidents and emergency points." />
        <ErrorState message={(overviewQuery.error as Error)?.message ?? 'Site map data could not be loaded.'} onRetry={() => { void overviewQuery.refetch() }} />
      </div>
    )
  }

  const projectName = data.project?.name ?? activeProject?.name ?? 'Project site'
  const counts = data.counts

  return (
    <div className="space-y-5">
      <PageHeader
        title="Project overview and site map"
        description={`Site layout for ${projectName}: zones, gates, permits, observations, incidents, assembly points and fire equipment.`}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={overviewQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void overviewQuery.refetch() }} disabled={overviewQuery.isFetching}>Refresh</Button>
            {canUseGate && <Button variant="secondary" size="sm" icon={<DoorOpen size={13} />} onClick={() => navigate('gate-dashboard')}>Gate control room</Button>}
          </>
        }
      />

      {projectId === 'all' && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-info-soft px-3.5 py-2.5 text-label text-ink-2">
          <Layers size={14} className="shrink-0 text-info" />
          <span>You are viewing all projects. The map shows <span className="font-bold text-ink">{projectName}</span>. Pick another project in the top bar to see its site.</span>
        </div>
      )}

      {/* Counts strip */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6" aria-label="Site overview counts">
        <StatPill label="Permits in play" value={counts.permits} tone="gold" />
        <StatPill label="Open observations" value={counts.observations} tone="info" />
        <StatPill label="Open incidents" value={counts.incidents} tone={counts.incidents > 0 ? 'critical' : 'success'} />
        <StatPill label="Equipment register" value={counts.equipment} tone="neutral" />
        <StatPill label="Workforce inside" value={counts.workforce} tone="success" />
        <StatPill label="Visitors inside" value={counts.visitors} tone="neutral" />
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Map card */}
        <section className="surface min-w-0 overflow-hidden xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <MapPin size={18} className="text-ink-3" />
              <div>
                <h2 className="font-display text-sub font-semibold text-ink">Interactive site map</h2>
                <p className="text-meta text-ink-2">{(data.project?.location ?? activeProject?.location) || 'Site boundary'}, updated {formatRelative(data.generatedAt)}</p>
              </div>
            </div>
            <Button variant="ghost" size="xs" onClick={() => setLayers(allOn ? { zones: true, permits: false, observations: false, incidents: false, emergency: false, fire: false, other: false } : DEFAULT_LAYERS)}>{allOn ? 'Focus on zones' : 'Show all layers'}</Button>
          </div>

          {/* Layer toggles */}
          <div className="flex flex-wrap gap-1.5 border-b border-line-soft bg-surface-2 px-4 py-2.5" role="group" aria-label="Map layers">
            {LAYER_DEFS.map((layer) => {
              const Icon = layer.icon
              const active = layers[layer.id]
              return (
                <button
                  key={layer.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleLayer(layer.id)}
                  className={cn(
                    'inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-label font-semibold',
                    active ? 'border-line-strong bg-surface text-ink' : 'border-dashed border-line bg-transparent text-ink-3 hover:text-ink',
                  )}
                >
                  <span className={cn('size-2 rounded-full', !active && 'opacity-40')} style={{ background: layer.color }} aria-hidden="true" />
                  <Icon size={12} className={active ? 'text-ink-2' : 'text-ink-3'} />
                  {layer.label}
                </button>
              )
            })}
          </div>

          {/* Map canvas */}
          <div className="p-3 sm:p-4">
            <div
              className="dot-grid relative aspect-[16/10] min-h-[380px] w-full overflow-hidden rounded-xl border border-line bg-surface-2"
            >
              {/* No site layout yet (a workspace project starts without one): say so instead of an empty canvas. */}
              {!data.zones.length && (
                <div className="absolute inset-0 z-10 grid place-items-center p-6">
                  <div className="max-w-sm rounded-xl border border-line bg-surface px-5 py-4 text-center">
                    <MapPin size={22} className="mx-auto text-ink-3" />
                    <div className="mt-2.5 text-body font-semibold text-ink">No site layout for {projectName} yet</div>
                    <p className="mt-1 text-label leading-relaxed text-ink-2">Zones, gates, assembly points and fire equipment appear here once the site layout is added. Live permits, observations and incidents are listed in their registers.</p>
                  </div>
                </div>
              )}
              {/* Zones geometry */}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
                {layers.zones && data.zones.map((zone) => {
                  const selected = selectedZone?.id === zone.id
                  return (
                    <rect
                      key={zone.id}
                      x={zone.x}
                      y={zone.y}
                      width={zone.w}
                      height={zone.h}
                      rx={1.4}
                      fill={zone.color}
                      fillOpacity={selected ? 0.17 : 0.06}
                      stroke={zone.color}
                      strokeOpacity={selected ? 0.95 : 0.4}
                      strokeWidth={selected ? 1.6 : 0.9}
                      strokeDasharray={zone.type === 'excavation' ? '2 1.4' : undefined}
                      vectorEffect="non-scaling-stroke"
                      className="cursor-pointer transition-[fill-opacity,stroke-opacity] duration-200"
                      onClick={() => { setSelectedZoneId(zone.id); setSelectedPoint(null) }}
                    />
                  )
                })}
                {!layers.zones && (
                  <line x1="2" y1="2" x2="98" y2="2" stroke="var(--border)" strokeWidth="1" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
                )}
              </svg>

              {/* Zone selectable labels */}
              {layers.zones && data.zones.map((zone) => {
                const selected = selectedZone?.id === zone.id
                return (
                  <button
                    key={zone.id}
                    type="button"
                    onClick={() => { setSelectedZoneId(zone.id); setSelectedPoint(null) }}
                    title={zone.name}
                    aria-pressed={selected}
                    className={cn(
                      'absolute z-10 inline-flex max-w-[46%] items-center gap-1.5 rounded-md border px-1.5 py-1 text-left',
                      selected ? 'border-action bg-surface text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink',
                    )}
                    style={{ left: `calc(${zone.x}% + 6px)`, top: `calc(${zone.y}% + 6px)` }}
                  >
                    <span className="size-2 shrink-0 rounded-sm" style={{ background: zone.color }} aria-hidden="true" />
                    <span className="truncate text-meta font-semibold">{zone.name}</span>
                  </button>
                )
              })}

              {/* Gates */}
              {data.gates.map((gate) => (
                <button
                  key={gate.id}
                  type="button"
                  onClick={() => setSelectedPoint({ kind: 'gate', id: gate.id, label: gate.name, sublabel: `${gate.type}, ${gate.status}`, status: gate.status, type: 'Gate' })}
                  title={`${gate.name}, ${gate.type}, ${gate.status}`}
                  aria-label={`${gate.name}, ${gate.type}, ${gate.status}`}
                  className="absolute z-20 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md border-2 border-surface bg-action text-on-action"
                  style={{ left: `${gate.x}%`, top: `${gate.y}%` }}
                >
                  <DoorOpen size={13} strokeWidth={2.4} />
                </button>
              ))}

              {/* Emergency points */}
              {layers.emergency && data.emergencyPoints.map((point) => (
                <button
                  key={point.id}
                  type="button"
                  onClick={() => setSelectedPoint({ kind: 'emergency', id: point.id, label: point.name, sublabel: point.type === 'assembly' ? 'Emergency assembly point' : 'Emergency egress route', type: point.type === 'assembly' ? 'Assembly point' : 'Emergency exit' })}
                  title={point.name}
                  aria-label={point.name}
                  className="absolute z-20 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-surface bg-success text-on-success"
                  style={{ left: `${point.x}%`, top: `${point.y}%` }}
                >
                  {point.type === 'assembly' ? <LifeBuoy size={13} strokeWidth={2.4} /> : <Siren size={13} strokeWidth={2.4} />}
                </button>
              ))}

              {/* Fire equipment */}
              {layers.fire && data.fireEquipment.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedPoint({ kind: 'fire', id: item.id, label: item.name, sublabel: 'Fire fighting equipment & point', type: 'Fire equipment' })}
                  title={item.name}
                  aria-label={item.name}
                  className="absolute z-20 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md border-2 border-surface bg-warning text-surface"
                  style={{ left: `${item.x}%`, top: `${item.y}%` }}
                >
                  <Flame size={12} strokeWidth={2.4} />
                </button>
              ))}

              {/* Record markers */}
              {visibleMarkers.map((marker) => (
                <button
                  key={marker.id}
                  type="button"
                  onClick={() => {
                    setSelectedZoneId(marker.zoneId)
                    setSelectedPoint({ kind: 'marker', id: marker.id, label: marker.name, sublabel: `${marker.code}, ${marker.status}, ${marker.location || 'Site'}`, status: marker.status, type: marker.type, recordId: marker.id, module: marker.module })
                  }}
                  title={`${marker.code}, ${marker.name}, ${marker.status}`}
                  aria-label={`${marker.code} ${marker.name}, ${marker.status}`}
                  className="absolute z-30 grid size-[26px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md border-2 border-surface text-surface hover:z-40"
                  style={{ left: `${marker.x}%`, top: `${marker.y}%`, background: markerColor(marker.type) }}
                >
                  <MarkerIcon type={marker.type} size={13} />
                </button>
              ))}

              {/* Selected point floating card */}
              {selectedPoint && (
                <div className="absolute inset-x-3 bottom-3 z-40 flex flex-wrap items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-3 shadow-pop animate-scale-in sm:inset-x-auto sm:left-3 sm:max-w-sm">
                  <span className="grid size-9 shrink-0 place-items-center text-ink-2">
                    {selectedPoint.kind === 'gate' ? <DoorOpen size={16} /> : selectedPoint.kind === 'emergency' ? <LifeBuoy size={16} /> : selectedPoint.kind === 'fire' ? <Flame size={16} /> : <MarkerIcon type={selectedPoint.type ?? ''} size={16} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-ui font-bold text-ink">{selectedPoint.label}</div>
                    <div className="mt-0.5 truncate text-meta text-ink-2">{selectedPoint.sublabel}</div>
                  </div>
                  {selectedPoint.kind === 'marker' && selectedPoint.recordId && (
                    <Button size="xs" variant="secondary" onClick={() => openRecord({ id: selectedPoint.recordId as string, type: selectedPoint.type, module: selectedPoint.module })}>Open record</Button>
                  )}
                  {selectedPoint.kind === 'gate' && canUseGate && (
                    <Button size="xs" variant="secondary" onClick={() => navigate('gate-dashboard')}>Gate room</Button>
                  )}
                  <Button size="xs" variant="ghost" onClick={() => setSelectedPoint(null)}>Close</Button>
                </div>
              )}
            </div>

            {/* Legend */}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-meta text-ink-3">
              {LAYER_DEFS.filter((layer) => layer.id !== 'other').map((layer) => (
                <span key={layer.id} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: layer.color }} aria-hidden="true" />{layer.label}</span>
              ))}
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: 'var(--chart-green)' }} aria-hidden="true" />Equipment</span>
              <span className="ml-auto hidden sm:inline">{visibleMarkers.length} pin{visibleMarkers.length === 1 ? '' : 's'} shown</span>
              <span className="inline-flex items-center gap-1.5 font-semibold "><span className="text-ink">N</span>Site boundary, not to scale</span>
            </div>
          </div>
        </section>

        {/* Inspector */}
        <aside className="min-w-0 space-y-4 xl:col-span-4">
          <section className="surface overflow-hidden">
            <div className="border-b border-line-soft px-4 py-3.5">
              <div className="text-meta font-semibold text-ink-3">Zone details</div>
              {selectedZone ? (
                <>
                  <h2 className="mt-1 font-display text-title font-semibold leading-snug text-ink">{selectedZone.name}</h2>
                  <p className="mt-1 text-label leading-relaxed text-ink-2">{selectedZone.description}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Badge tone="neutral">{selectedZone.type}</Badge>
                  </div>
                </>
              ) : <p className="mt-1 text-ui text-ink-2">{data.zones.length ? 'Select a zone on the map.' : 'No zones mapped yet.'}</p>}
            </div>
            {selectedZone && (
              <>
                <div className="grid grid-cols-2 gap-2 p-3.5">
                  {[
                    { label: 'Permits in play', value: selectedZone.permits, icon: ShieldCheck, tone: 'text-action' },
                    { label: 'Open observations', value: selectedZone.observations, icon: Eye, tone: 'text-action' },
                    { label: 'Open incidents', value: selectedZone.incidents, icon: AlertTriangle, tone: selectedZone.incidents > 0 ? 'text-critical' : 'text-success' },
                    { label: 'Workforce inside (est.)', value: selectedZone.workforce, icon: Users, tone: 'text-success' },
                  ].map((item) => {
                    const Icon = item.icon
                    return (
                      <div key={item.label} className="rounded-lg border border-line-soft bg-surface-2 px-3 py-2.5">
                        <div className="flex items-center justify-between gap-1"><span className="text-meta font-semibold text-ink-2">{item.label}</span><Icon size={14} className={item.tone} /></div>
                        <div className="mt-1 tabular font-display text-h3 font-bold leading-none text-ink">{item.value}</div>
                      </div>
                    )
                  })}
                </div>
                <div className="border-t border-line-soft px-4 py-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-meta font-semibold text-ink-2">Records in this zone</span>
                    <span className="font-mono text-meta font-bold text-ink-3">{zoneMarkers.length}</span>
                  </div>
                </div>
                {zoneMarkers.length === 0 ? (
                  <div className="px-4 py-6 text-center text-label leading-relaxed text-ink-2">No open permits, observations, incidents or other active markers are placed in this zone.</div>
                ) : (
                  <ul className="max-h-[290px] divide-y divide-line-soft overflow-y-auto muted-scroll">
                    {zoneMarkers.map((marker) => (
                      <li key={marker.id}>
                        <button
                          type="button"
                          onClick={() => openRecord({ id: marker.id, type: marker.type, module: marker.module })}
                          className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-2"
                        >
                          <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md text-surface" style={{ background: markerColor(marker.type) }}><MarkerIcon type={marker.type} size={13} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ui font-bold text-ink">{marker.name}</span>
                            <span className="mt-0.5 block truncate font-mono text-meta font-semibold text-action">{marker.code}</span>
                            <span className="mt-0.5 block truncate text-meta text-ink-3">{marker.location || 'Site'}, {marker.module}</span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1">
                            <Badge tone={statusTone(marker.status)} dot>{marker.status}</Badge>
                            <Badge tone={priorityTone(marker.priority)}>{marker.priority ?? '—'}</Badge>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          {/* Emergency infrastructure */}
          <section className="surface p-4">
            <h2 className="mb-3 font-display text-sub font-semibold text-ink">Emergency points</h2>
            {data.emergencyPoints.length === 0 && data.fireEquipment.length === 0 ? (
              <p className="text-label leading-relaxed text-ink-2">Assembly points, emergency exits and fire equipment show here once the site layout is added.</p>
            ) : (
            <>
            <ul className="space-y-2">
              {data.emergencyPoints.map((point) => (
                <li key={point.id} className="flex items-center gap-2.5 rounded-lg border border-line-soft bg-surface-2 px-3 py-2">
                  <span className="grid size-7 shrink-0 place-items-center text-success">{point.type === 'assembly' ? <LifeBuoy size={16} /> : <Siren size={16} />}</span>
                  <span className="min-w-0 flex-1 truncate text-label font-semibold text-ink-2">{point.name}</span>
                  <span className="text-meta font-semibold text-ink-3">{point.type === 'assembly' ? 'Assembly' : 'Exit'}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 border-t border-line-soft pt-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-meta font-semibold text-ink-2">Fire equipment</span>
                <span className="font-mono text-meta font-bold text-ink-3">{data.fireEquipment.length} point{data.fireEquipment.length === 1 ? '' : 's'}</span>
              </div>
              <ul className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-1">
                {data.fireEquipment.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 rounded-lg border border-line-soft bg-surface-2 px-2.5 py-1.5 text-label font-semibold text-ink-2">
                    <Flame size={12} className="shrink-0 text-warning" /><span className="truncate">{item.name}</span>
                  </li>
                ))}
              </ul>
            </div>
            </>
            )}
          </section>

          {/* Site facts */}
          <section className="surface p-4">
            <h2 className="mb-3 font-display text-sub font-semibold text-ink">Project facts</h2>
            <dl className="space-y-2.5 text-label">
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Project</dt><dd className="text-right font-semibold text-ink">{projectName}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Client</dt><dd className="text-right font-semibold text-ink-2">{data.project?.client ?? activeProject?.client ?? '—'}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Location</dt><dd className="text-right font-semibold text-ink-2">{data.project?.location ?? activeProject?.location ?? '—'}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Manager</dt><dd className="text-right font-semibold text-ink-2">{data.project?.manager ?? activeProject?.manager ?? '—'}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Zones mapped</dt><dd className="text-right font-semibold text-ink-2">{data.zones.length}</dd></div>
            </dl>
            {data.zones.length > 0 && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-line-soft bg-surface-2 px-3 py-2.5 text-meta leading-relaxed text-ink-3">
                <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-success" />
                Workers per zone is an estimate based on who is inside the gate. Map pins sit in the zone named in each record’s location.
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
