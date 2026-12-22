import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowUpFromLine, Building2, CheckCircle2, ClipboardCheck, DoorOpen, Eye, Flame, Layers, LifeBuoy, MapPin, RefreshCw, ShieldCheck, Siren, Users, Wrench,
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
  { id: 'zones', label: 'Zones', color: '#94A3B8', icon: Layers },
  { id: 'permits', label: 'Permits', color: '#8DB9F0', icon: ShieldCheck },
  { id: 'observations', label: 'Observations', color: '#438BD8', icon: Eye },
  { id: 'incidents', label: 'Incidents', color: '#D94B4B', icon: AlertTriangle },
  { id: 'emergency', label: 'Assembly & exits', color: '#20A779', icon: LifeBuoy },
  { id: 'fire', label: 'Fire equipment', color: '#F5B69E', icon: Flame },
  { id: 'other', label: 'Other records', color: '#A78BFA', icon: ClipboardCheck },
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
    case 'permit': return '#8DB9F0'
    case 'observation': return '#438BD8'
    case 'incident': return '#D94B4B'
    case 'equipment': return '#14B8A6'
    case 'inspection': return '#A78BFA'
    case 'lifting': return '#F5B69E'
    case 'emergency': return '#20A779'
    default: return '#94A3B8'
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
        <PageHeader eyebrow="Overview · Project Overview" title="Project Overview" description="Interactive site map, zones, permits, incidents and emergency infrastructure." />
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">{[...Array(6)].map((_, index) => <Skeleton key={index} className="h-16 rounded-xl" />)}</div>
        <div className="grid gap-4 xl:grid-cols-12"><div className="surface p-4 xl:col-span-8"><Skeleton className="h-10 w-full rounded-xl" /><Skeleton className="mt-3 aspect-[16/10] w-full rounded-2xl" /></div><div className="surface p-4 xl:col-span-4"><Skeleton className="h-5 w-40" /><div className="mt-4 grid grid-cols-2 gap-2">{[...Array(4)].map((_, index) => <Skeleton key={index} className="h-16 rounded-xl" />)}</div></div></div>
      </div>
    )
  }
  if (overviewQuery.isError || !data) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Overview · Project Overview" title="Project Overview" description="Interactive site map, zones, permits, incidents and emergency infrastructure." />
        <ErrorState message={(overviewQuery.error as Error)?.message ?? 'Site map data could not be loaded.'} onRetry={() => { void overviewQuery.refetch() }} />
      </div>
    )
  }

  const projectName = data.project?.name ?? activeProject?.name ?? 'Project site'
  const counts = data.counts

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Overview · Project Overview"
        title="Project Overview & Site Map"
        description={`Interactive site layout for ${projectName} — zones, gates, permits, observations, incidents, emergency assembly points and fire equipment, grounded in live records.`}
        actions={
          <>
            <Button variant="secondary" size="sm" icon={<RefreshCw size={13} className={overviewQuery.isFetching ? 'animate-spin' : undefined} />} onClick={() => { void overviewQuery.refetch() }} disabled={overviewQuery.isFetching}>Refresh</Button>
            {canUseGate && <Button variant="secondary" size="sm" icon={<DoorOpen size={13} />} onClick={() => navigate('gate-dashboard')}>Gate Control Room</Button>}
          </>
        }
      />

      {projectId === 'all' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-info/25 bg-info-soft px-3.5 py-2.5 text-[11.5px] text-ink-2">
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
              <span className="grid size-9 place-items-center rounded-xl border border-gold-bright/25 bg-gold-soft text-gold"><MapPin size={17} /></span>
              <div>
                <h2 className="font-display text-[15px] font-semibold tracking-tight text-ink">Interactive site map</h2>
                <p className="text-[10.5px] text-ink-2">{(data.project?.location ?? activeProject?.location) || 'Site boundary'} · updated {formatRelative(data.generatedAt)}</p>
              </div>
            </div>
            <Button variant="ghost" size="xs" onClick={() => setLayers(allOn ? { zones: true, permits: false, observations: false, incidents: false, emergency: false, fire: false, other: false } : DEFAULT_LAYERS)}>{allOn ? 'Focus on zones' : 'Show all layers'}</Button>
          </div>

          {/* Layer toggles */}
          <div className="flex flex-wrap gap-1.5 border-b border-line-soft bg-surface-2/40 px-4 py-2.5" role="group" aria-label="Map layers">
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
                    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-all',
                    active ? 'border-line bg-surface text-ink shadow-sm' : 'border-dashed border-line bg-transparent text-ink-3 opacity-70 hover:opacity-100',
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
              className="dot-grid relative aspect-[16/10] min-h-[380px] w-full overflow-hidden rounded-2xl border border-line bg-surface-2"
              style={{ backgroundImage: 'radial-gradient(color-mix(in srgb, var(--text-3) 24%, transparent) 0.8px, transparent 0.8px), radial-gradient(ellipse at top left, color-mix(in srgb, var(--gold-bright) 8%, transparent), transparent 55%), radial-gradient(ellipse at bottom right, color-mix(in srgb, var(--info) 8%, transparent), transparent 55%)', backgroundSize: '18px 18px, 100% 100%, 100% 100%' }}
            >
              {/* No site layout yet (a workspace project starts without one): say so instead of an empty canvas. */}
              {!data.zones.length && (
                <div className="absolute inset-0 z-10 grid place-items-center p-6">
                  <div className="max-w-sm rounded-2xl border border-line bg-surface/90 px-5 py-4 text-center shadow-sm backdrop-blur">
                    <div className="mx-auto grid size-10 place-items-center rounded-xl border border-line bg-surface-2 text-ink-3"><MapPin size={18} /></div>
                    <div className="mt-2.5 text-[13px] font-semibold text-ink">No site layout for {projectName} yet</div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-ink-2">Zones, gates, assembly points and fire equipment appear here once the site layout is added. Live permits, observations and incidents are listed in their registers.</p>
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
                      'absolute z-10 inline-flex max-w-[46%] items-center gap-1.5 rounded-lg border px-1.5 py-1 text-left backdrop-blur transition-all',
                      selected ? 'border-gold-bright/60 bg-surface/95 text-ink shadow-sm' : 'border-line/80 bg-surface/75 text-ink-2 hover:border-ink-3/50 hover:text-ink',
                    )}
                    style={{ left: `calc(${zone.x}% + 6px)`, top: `calc(${zone.y}% + 6px)` }}
                  >
                    <span className="size-2 shrink-0 rounded-sm" style={{ background: zone.color }} aria-hidden="true" />
                    <span className="truncate text-[9.5px] font-extrabold uppercase tracking-[0.06em] sm:text-[10px]">{zone.name}</span>
                  </button>
                )
              })}

              {/* Gates */}
              {data.gates.map((gate) => (
                <button
                  key={gate.id}
                  type="button"
                  onClick={() => setSelectedPoint({ kind: 'gate', id: gate.id, label: gate.name, sublabel: `${gate.type} · ${gate.status}`, status: gate.status, type: 'Gate' })}
                  title={`${gate.name} · ${gate.type} · ${gate.status}`}
                  aria-label={`${gate.name}, ${gate.type}, ${gate.status}`}
                  className="absolute z-20 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-lg border-2 border-surface bg-gradient-to-br from-[#8DB9F0] to-[#5B93CF] text-[#13213A] shadow-[0_6px_14px_-6px_rgba(0,0,0,.6)] transition-transform hover:scale-110"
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
                  className="absolute z-20 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-surface bg-success text-white shadow-[0_6px_14px_-6px_rgba(0,0,0,.6)] transition-transform hover:scale-110"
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
                  className="absolute z-20 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md border-2 border-surface bg-[#F5B69E] text-[#13213A] shadow-[0_6px_14px_-6px_rgba(0,0,0,.6)] transition-transform hover:scale-110"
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
                    setSelectedPoint({ kind: 'marker', id: marker.id, label: marker.name, sublabel: `${marker.code} · ${marker.status} · ${marker.location || 'Site'}`, status: marker.status, type: marker.type, recordId: marker.id, module: marker.module })
                  }}
                  title={`${marker.code} · ${marker.name} · ${marker.status}`}
                  aria-label={`${marker.code} ${marker.name}, ${marker.status}`}
                  className="absolute z-30 grid size-[26px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-lg border-2 border-surface text-[#0B111C] shadow-[0_8px_16px_-6px_rgba(0,0,0,.55)] transition-transform hover:z-40 hover:scale-110"
                  style={{ left: `${marker.x}%`, top: `${marker.y}%`, background: markerColor(marker.type) }}
                >
                  <MarkerIcon type={marker.type} size={13} />
                </button>
              ))}

              {/* Selected point floating card */}
              {selectedPoint && (
                <div className="absolute inset-x-3 bottom-3 z-40 flex flex-wrap items-center gap-2.5 rounded-xl border border-line bg-surface/95 px-3.5 py-3 shadow-pop backdrop-blur animate-fade-in sm:inset-x-auto sm:left-3 sm:max-w-sm">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-gold-bright/25 bg-gold-soft text-gold">
                    {selectedPoint.kind === 'gate' ? <DoorOpen size={16} /> : selectedPoint.kind === 'emergency' ? <LifeBuoy size={16} /> : selectedPoint.kind === 'fire' ? <Flame size={16} /> : <MarkerIcon type={selectedPoint.type ?? ''} size={16} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-bold text-ink">{selectedPoint.label}</div>
                    <div className="mt-0.5 truncate text-[10.5px] text-ink-2">{selectedPoint.sublabel}</div>
                  </div>
                  {selectedPoint.kind === 'marker' && selectedPoint.recordId && (
                    <Button size="xs" variant="secondary" onClick={() => openRecord({ id: selectedPoint.recordId as string, type: selectedPoint.type, module: selectedPoint.module })}>Open record</Button>
                  )}
                  {selectedPoint.kind === 'gate' && canUseGate && (
                    <Button size="xs" variant="secondary" onClick={() => navigate('gate-dashboard')}>Gate room</Button>
                  )}
                  <button type="button" onClick={() => setSelectedPoint(null)} className="text-[10.5px] font-bold text-ink-3 hover:text-ink">Close</button>
                </div>
              )}
            </div>

            {/* Legend */}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[10px] text-ink-3">
              {LAYER_DEFS.filter((layer) => layer.id !== 'other').map((layer) => (
                <span key={layer.id} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: layer.color }} aria-hidden="true" />{layer.label}</span>
              ))}
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#14B8A6]" aria-hidden="true" />Equipment</span>
              <span className="ml-auto hidden sm:inline">{visibleMarkers.length} pin{visibleMarkers.length === 1 ? '' : 's'} shown</span>
              <span className="inline-flex items-center gap-1.5 font-extrabold uppercase tracking-[0.1em]"><span className="text-gold">N</span>Site boundary · not to scale</span>
            </div>
          </div>
        </section>

        {/* Inspector */}
        <aside className="min-w-0 space-y-4 xl:col-span-4">
          <section className="surface overflow-hidden">
            <div className="border-b border-line-soft px-4 py-3.5">
              <div className="eyebrow flex items-center gap-1.5"><Layers size={12} />Zone inspector</div>
              {selectedZone ? (
                <>
                  <h2 className="mt-1 font-display text-[17px] font-semibold leading-snug tracking-tight text-ink">{selectedZone.name}</h2>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-ink-2">{selectedZone.description}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Badge tone="neutral">{selectedZone.type}</Badge>
                  </div>
                </>
              ) : <p className="mt-1 text-[12px] text-ink-2">{data.zones.length ? 'Select a zone on the map.' : 'No zones mapped yet.'}</p>}
            </div>
            {selectedZone && (
              <>
                <div className="grid grid-cols-2 gap-2 p-3.5">
                  {[
                    { label: 'Permits in play', value: selectedZone.permits, icon: ShieldCheck, tone: 'text-gold' },
                    { label: 'Open observations', value: selectedZone.observations, icon: Eye, tone: 'text-info' },
                    { label: 'Open incidents', value: selectedZone.incidents, icon: AlertTriangle, tone: selectedZone.incidents > 0 ? 'text-critical' : 'text-success' },
                    { label: 'Workforce inside (est.)', value: selectedZone.workforce, icon: Users, tone: 'text-success' },
                  ].map((item) => {
                    const Icon = item.icon
                    return (
                      <div key={item.label} className="rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2.5">
                        <div className="flex items-center justify-between gap-1"><span className="text-[9px] font-extrabold uppercase tracking-[0.11em] text-ink-3">{item.label}</span><Icon size={12} className={item.tone} /></div>
                        <div className="mt-1 font-display text-[21px] font-semibold leading-none text-ink">{item.value}</div>
                      </div>
                    )
                  })}
                </div>
                <div className="border-t border-line-soft px-4 py-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Records in this zone</span>
                    <span className="font-mono text-[10px] font-bold text-ink-3">{zoneMarkers.length}</span>
                  </div>
                </div>
                {zoneMarkers.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[11.5px] leading-relaxed text-ink-2">No open permits, observations, incidents or other active markers are placed in this zone.</div>
                ) : (
                  <ul className="max-h-[290px] divide-y divide-line-soft overflow-y-auto muted-scroll">
                    {zoneMarkers.map((marker) => (
                      <li key={marker.id}>
                        <button
                          type="button"
                          onClick={() => openRecord({ id: marker.id, type: marker.type, module: marker.module })}
                          className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-2/60"
                        >
                          <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg text-[#0B111C]" style={{ background: markerColor(marker.type) }}><MarkerIcon type={marker.type} size={13} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12px] font-bold text-ink">{marker.name}</span>
                            <span className="mt-0.5 block truncate font-mono text-[10px] font-semibold text-gold">{marker.code}</span>
                            <span className="mt-0.5 block truncate text-[10px] text-ink-3">{marker.location || 'Site'} · {marker.module}</span>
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
            <div className="eyebrow mb-3 flex items-center gap-1.5"><LifeBuoy size={12} className="text-success" />Emergency infrastructure</div>
            {data.emergencyPoints.length === 0 && data.fireEquipment.length === 0 ? (
              <p className="text-[11.5px] leading-relaxed text-ink-2">Assembly points, emergency exits and fire equipment show here once the site layout is added.</p>
            ) : (
            <>
            <ul className="space-y-2">
              {data.emergencyPoints.map((point) => (
                <li key={point.id} className="flex items-center gap-2.5 rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-success/25 bg-success-soft text-success">{point.type === 'assembly' ? <LifeBuoy size={13} /> : <Siren size={13} />}</span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-ink-2">{point.name}</span>
                  <span className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink-3">{point.type === 'assembly' ? 'Assembly' : 'Exit'}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 border-t border-line-soft pt-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-3">Fire equipment</span>
                <span className="font-mono text-[10px] font-bold text-ink-3">{data.fireEquipment.length} point{data.fireEquipment.length === 1 ? '' : 's'}</span>
              </div>
              <ul className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-1">
                {data.fireEquipment.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 rounded-lg border border-line-soft bg-surface-2/40 px-2.5 py-1.5 text-[11px] font-semibold text-ink-2">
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
            <div className="eyebrow mb-3 flex items-center gap-1.5"><Building2 size={12} />Project facts</div>
            <dl className="space-y-2.5 text-[11.5px]">
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Project</dt><dd className="text-right font-semibold text-ink">{projectName}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Client</dt><dd className="text-right font-semibold text-ink-2">{data.project?.client ?? activeProject?.client ?? '—'}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Location</dt><dd className="text-right font-semibold text-ink-2">{data.project?.location ?? activeProject?.location ?? '—'}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Manager</dt><dd className="text-right font-semibold text-ink-2">{data.project?.manager ?? activeProject?.manager ?? '—'}</dd></div>
              <div className="flex items-start justify-between gap-3"><dt className="text-ink-3">Zones mapped</dt><dd className="text-right font-semibold text-ink-2">{data.zones.length}</dd></div>
            </dl>
            {data.zones.length > 0 && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-line-soft bg-surface-2/40 px-3 py-2.5 text-[10.5px] leading-relaxed text-ink-3">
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
