import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowUpFromLine, ClipboardCheck, DoorOpen, Eye, Flame, HardHat, LifeBuoy, MapPin, ShieldCheck, Siren, Wrench, X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../lib/app-context'
import { getOverview } from '../lib/api'
import type { OverviewData, ProjectSummary, SiteMarker, SiteZone } from '../lib/types'
import { cn, priorityTone, statusTone } from '../lib/utils'
import { Badge, Button, IconButton, PageHeader, Panel, RefreshButton } from '../components/ui/primitives'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { EmptyState, ErrorState, Skeleton } from '../components/ui/states'

type LayerKey = 'zones' | 'gates' | 'permits' | 'observations' | 'incidents' | 'emergency' | 'fire' | 'other'

/*
 * The map's layers. One colour for each, used for its pins and for its key, so the row of layer buttons above the
 * map is also the map's legend. Zones are areas in their own colours, so their key is an outline.
 */
const LAYERS: Array<{ id: LayerKey; label: string; color: string }> = [
  { id: 'zones', label: 'Zones', color: 'var(--text-3)' },
  { id: 'gates', label: 'Gates', color: 'var(--text)' },
  { id: 'permits', label: 'Permits', color: 'var(--chart-1)' },
  { id: 'observations', label: 'Observations', color: 'var(--chart-7)' },
  { id: 'incidents', label: 'Incidents', color: 'var(--chart-8)' },
  { id: 'emergency', label: 'Emergency points', color: 'var(--chart-6)' },
  { id: 'fire', label: 'Fire equipment', color: 'var(--chart-2)' },
  { id: 'other', label: 'Other records', color: 'var(--chart-slate)' },
]
const layerColor = Object.fromEntries(LAYERS.map((layer) => [layer.id, layer.color])) as Record<LayerKey, string>

const ALL_LAYERS: Record<LayerKey, boolean> = { zones: true, gates: true, permits: true, observations: true, incidents: true, emergency: true, fire: true, other: true }
const BASE_ONLY: Record<LayerKey, boolean> = { zones: true, gates: true, permits: false, observations: false, incidents: false, emergency: false, fire: false, other: false }

/** Where the command centre leaves the zone to open first. */
const ZONE_KEY = 'sentrava.overview.zone'

function startZone(): string {
  try { return sessionStorage.getItem(ZONE_KEY) ?? '' } catch { return '' }
}

function markerLayer(type: string): LayerKey {
  if (type === 'permit') return 'permits'
  if (type === 'observation') return 'observations'
  if (type === 'incident') return 'incidents'
  return 'other'
}

function MarkerIcon({ type, size = 13 }: { type: string; size?: number }) {
  switch (type) {
    case 'permit': return <ShieldCheck size={size} />
    case 'observation': return <Eye size={size} />
    case 'incident': return <AlertTriangle size={size} />
    case 'equipment': return <Wrench size={size} />
    case 'lifting': return <ArrowUpFromLine size={size} />
    case 'emergency': return <Siren size={size} />
    default: return <ClipboardCheck size={size} />
  }
}

interface SelectedPoint {
  id: string
  label: string
  sublabel: string
  /** A record pin: the record it opens. */
  record?: { id: string; type: string; module: string }
  gate?: boolean
  /** A zone: its details panel is beside the map on a wide screen, so the card shows only below that. */
  zone?: boolean
}

const plural = (count: number, word: string) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`
/** A pin on the map. The unseen edge around it makes it easier to press with a finger. */
const pin = "absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center border-2 border-surface text-surface before:absolute before:-inset-1.5 before:content-['']"

/** What is open in a zone, in words. */
function zoneOpenItems(zone: SiteZone): string {
  return [
    zone.permits > 0 && plural(zone.permits, 'open permit'),
    zone.observations > 0 && plural(zone.observations, 'open observation'),
    zone.workforce > 0 && `about ${plural(zone.workforce, 'worker')} inside`,
  ].filter(Boolean).join(', ')
}

export function ProjectOverviewPage() {
  const { projectId, projects, openRecord, navigate, context } = useApp()
  const canUseGate = Boolean(context?.canUseGate)
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>(ALL_LAYERS)
  const [selectedZoneId, setSelectedZoneId] = useState<string>(startZone)
  const [selectedPoint, setSelectedPoint] = useState<SelectedPoint | null>(null)

  // The zone asked for by the command centre is used once.
  useEffect(() => { try { sessionStorage.removeItem(ZONE_KEY) } catch { /* storage is off */ } }, [])

  const overviewQuery = useQuery({ queryKey: ['overview', projectId], queryFn: ({ signal }) => getOverview(signal) })
  const data = overviewQuery.data
  const activeProject = projects.find((project) => project.id === projectId)

  const selectedZone = useMemo<SiteZone | null>(() => {
    if (!data) return null
    return data.zones.find((zone) => zone.id === selectedZoneId) ?? data.zones[0] ?? null
  }, [data, selectedZoneId])

  const zoneMarkers = useMemo<SiteMarker[]>(() => {
    if (!data || !selectedZone) return []
    return data.markers.filter((marker) => marker.zoneId === selectedZone.id)
  }, [data, selectedZone])

  const header = (note?: string) => (
    <PageHeader
      title="Project overview"
      note={note}
      actions={<RefreshButton onClick={() => { void overviewQuery.refetch() }} busy={overviewQuery.isFetching} />}
    />
  )

  if (overviewQuery.isLoading && !data) {
    return (
      <div className="space-y-6">
        {header()}
        <div className="grid gap-5 xl:grid-cols-12" aria-busy="true">
          <div className="surface space-y-3 p-5 xl:col-span-8"><Skeleton className="h-5 w-32" /><Skeleton className="h-56 w-full rounded-xl" /></div>
          <div className="surface space-y-3 self-start p-5 xl:col-span-4"><Skeleton className="h-5 w-40" />{[0, 1, 2].map((index) => <Skeleton key={index} className="h-8" />)}</div>
        </div>
      </div>
    )
  }
  if (overviewQuery.isError || !data) {
    return (
      <div className="space-y-6">
        {header()}
        <ErrorState message={(overviewQuery.error as Error)?.message ?? 'The site map could not be loaded.'} onRetry={() => { void overviewQuery.refetch() }} />
      </div>
    )
  }

  const project = data.project ?? activeProject ?? null
  const projectName = project?.name ?? 'This project'
  const hasLayout = data.zones.length > 0
  const counts = data.counts

  const hasItems: Record<LayerKey, boolean> = {
    zones: hasLayout,
    gates: data.gates.length > 0,
    permits: data.markers.some((marker) => markerLayer(marker.type) === 'permits'),
    observations: data.markers.some((marker) => markerLayer(marker.type) === 'observations'),
    incidents: data.markers.some((marker) => markerLayer(marker.type) === 'incidents'),
    emergency: data.emergencyPoints.length > 0,
    fire: data.fireEquipment.length > 0,
    other: data.markers.some((marker) => markerLayer(marker.type) === 'other'),
  }
  const shownLayers = LAYERS.filter((layer) => hasItems[layer.id])
  const toggleLayer = (key: LayerKey) => setLayers((current) => ({ ...current, [key]: !current[key] }))
  // A figure can put one kind of pin on its own on the map; pressing it again shows every layer.
  const focusedOn = (key: LayerKey) => layers[key] && LAYERS.every((layer) => layer.id === key || BASE_ONLY[layer.id] || !layers[layer.id])
  const focusLayer = (key: LayerKey) => setLayers(focusedOn(key) ? ALL_LAYERS : { ...BASE_ONLY, [key]: true })
  const onMap = (key: LayerKey, label: string, count: number) => (hasLayout && hasItems[key]
    ? { onClick: () => focusLayer(key), active: focusedOn(key), actionLabel: `${label}: ${count}. ${focusedOn(key) ? 'Only these are on the map. Press to show every layer' : 'Press to show only these on the map'}` }
    : {})
  /** Says so when some of a figure's records have no pin (their location names no zone). */
  const pinNote = (type: string, count: number) => {
    const pins = data.markers.filter((marker) => marker.type === type).length
    return hasLayout && count > 0 && pins < count ? `${pins.toLocaleString('en-IN')} of ${count.toLocaleString('en-IN')} on the map` : undefined
  }

  const figures: KpiItem[] = [
    { id: 'permits', label: 'Open permits', value: counts.permits, icon: ShieldCheck, tone: 'violet', hint: pinNote('permit', counts.permits), ...onMap('permits', 'Open permits', counts.permits) },
    { id: 'observations', label: 'Open observations', value: counts.observations, icon: Eye, tone: 'info', hint: pinNote('observation', counts.observations), ...onMap('observations', 'Open observations', counts.observations) },
    { id: 'incidents', label: 'Open incidents', value: counts.incidents, icon: AlertTriangle, tone: 'critical', hint: pinNote('incident', counts.incidents), ...onMap('incidents', 'Open incidents', counts.incidents) },
    { id: 'workforce', label: 'Workers inside', value: counts.workforce, icon: HardHat, tone: 'info', hint: counts.visitors > 0 ? `and ${plural(counts.visitors, 'visitor')}` : undefined },
  ]

  const selectZone = (zone: SiteZone) => {
    setSelectedZoneId(zone.id)
    const open = [zone.incidents > 0 && plural(zone.incidents, 'open incident'), zoneOpenItems(zone)].filter(Boolean).join(', ')
    setSelectedPoint({ id: zone.id, label: zone.name, sublabel: open || 'Nothing open', zone: true })
  }

  return (
    <div className="space-y-6">
      {header(projectId === 'all' ? `Showing ${projectName}. Pick another project to see its site.` : undefined)}

      <KpiStrip items={figures} columns={4} hideWhenEmpty label="Site figures" />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 xl:items-start">
        {hasLayout ? (
          <Panel title="Site map" className="xl:col-span-8" bodyClassName="space-y-3">
            {/* The layers that have something on the map: press one to hide or show it. The dots are the map's key. */}
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:p-0" role="group" aria-label="Map layers">
              {shownLayers.map((layer) => {
                const active = layers[layer.id]
                return (
                  <button
                    key={layer.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleLayer(layer.id)}
                    className={cn(
                      'inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-label font-semibold transition-colors',
                      active ? 'border-line-control bg-surface text-ink hover:bg-surface-2' : 'border-line-soft text-ink-3 hover:text-ink',
                    )}
                  >
                    <span
                      className={cn('size-2.5 shrink-0', layer.id === 'zones' ? 'rounded-[3px] border-2' : 'rounded-full', !active && 'opacity-35')}
                      style={layer.id === 'zones' ? { borderColor: layer.color } : { background: layer.color }}
                      aria-hidden="true"
                    />
                    {layer.label}
                  </button>
                )
              })}
            </div>

            <SiteMap
              data={data}
              layers={layers}
              selectedZoneId={selectedZone?.id ?? null}
              selectedPoint={selectedPoint}
              onSelectZone={selectZone}
              onSelectPoint={(point, zoneId) => { if (zoneId) setSelectedZoneId(zoneId); setSelectedPoint(point) }}
              onOpenRecord={openRecord}
              onOpenGate={canUseGate ? () => navigate('gate-dashboard') : undefined}
            />
          </Panel>
        ) : (
          <Panel className="xl:col-span-8">
            <EmptyState
              icon={<MapPin size={22} strokeWidth={1.7} />}
              title="No site map yet"
              description="Zones, gates and emergency points show here once this project’s site layout is set up."
            />
          </Panel>
        )}

        <div className="min-w-0 space-y-5 xl:col-span-4">
          {selectedZone && <ZoneDetails zone={selectedZone} markers={zoneMarkers} onOpenRecord={openRecord} />}
          <ProjectFacts name={projectName} project={project} />
        </div>
      </div>

      {(data.emergencyPoints.length > 0 || data.fireEquipment.length > 0) && (
        <div className="grid gap-5 md:grid-cols-2">
          {data.emergencyPoints.length > 0 && (
            <Panel title="Emergency points">
              <ul className="divide-y divide-line-soft">
                {data.emergencyPoints.map((point) => (
                  <li key={point.id} className="flex min-h-10 items-center justify-between gap-3 py-1.5">
                    <span className="min-w-0 text-label font-semibold text-ink">{point.name}</span>
                    <span className="shrink-0 text-meta text-ink-3">{point.type === 'assembly' ? 'Assembly point' : 'Emergency exit'}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {data.fireEquipment.length > 0 && (
            <Panel title="Fire equipment">
              <ul className="divide-y divide-line-soft">
                {data.fireEquipment.map((item) => (
                  <li key={item.id} className="flex min-h-10 items-center py-1.5 text-label font-semibold text-ink">{item.name}</li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      )}
    </div>
  )
}

/** The site plan: zones as areas, and a pin for each gate, emergency point, fire point and open record. */
function SiteMap({ data, layers, selectedZoneId, selectedPoint, onSelectZone, onSelectPoint, onOpenRecord, onOpenGate }: {
  data: OverviewData
  layers: Record<LayerKey, boolean>
  selectedZoneId: string | null
  selectedPoint: SelectedPoint | null
  onSelectZone: (zone: SiteZone) => void
  onSelectPoint: (point: SelectedPoint | null, zoneId?: string) => void
  onOpenRecord: (record: { id: string; type?: string; module?: string }) => void
  onOpenGate?: () => void
}) {
  const markers = data.markers.filter((marker) => layers[markerLayer(marker.type)])
  return (
    <div className="relative aspect-[16/10] min-h-[380px] w-full overflow-hidden rounded-xl bg-surface-2">
      {layers.zones && data.zones.map((zone) => {
        const selected = selectedZoneId === zone.id
        return (
          <button
            key={zone.id}
            type="button"
            onClick={() => onSelectZone(zone)}
            title={zone.name}
            aria-label={zone.name}
            aria-pressed={selected}
            className={cn('group @container absolute z-10 flex items-start justify-start rounded-lg border p-1.5 text-left focus-visible:-outline-offset-2', zone.type === 'excavation' && 'border-dashed')}
            style={{
              left: `${zone.x}%`, top: `${zone.y}%`, width: `${zone.w}%`, height: `${zone.h}%`,
              borderColor: `color-mix(in srgb, ${zone.color} ${selected ? 100 : 45}%, transparent)`,
              background: `color-mix(in srgb, ${zone.color} ${selected ? 20 : 8}%, transparent)`,
              boxShadow: selected ? `inset 0 0 0 1px ${zone.color}` : undefined,
            }}
          >
            {/* The name stays inside its zone, and is left out of a zone too narrow to hold it. */}
            <span className={cn(
              'hidden max-w-full rounded-md px-1.5 py-1 align-top text-meta font-semibold leading-tight line-clamp-3 @[4.5rem]:inline-block',
              selected ? 'bg-ink text-surface' : 'bg-surface text-ink-2 group-hover:text-ink',
            )}>{zone.name}</span>
          </button>
        )
      })}

      {layers.gates && data.gates.map((gate) => (
        <button
          key={gate.id}
          type="button"
          onClick={() => onSelectPoint({ id: gate.id, label: gate.name, sublabel: `${gate.type}, ${gate.status.toLowerCase()}`, gate: true })}
          title={`${gate.name}, ${gate.type}, ${gate.status}`}
          aria-label={`${gate.name}, ${gate.type}, ${gate.status}`}
          className={cn(pin, 'z-20 rounded-md')}
          style={{ left: `${gate.x}%`, top: `${gate.y}%`, background: layerColor.gates }}
        >
          <DoorOpen size={14} strokeWidth={2.3} />
        </button>
      ))}

      {layers.emergency && data.emergencyPoints.map((point) => {
        const kind = point.type === 'assembly' ? 'Assembly point' : 'Emergency exit'
        return (
          <button
            key={point.id}
            type="button"
            onClick={() => onSelectPoint({ id: point.id, label: point.name, sublabel: kind })}
            title={`${point.name}, ${kind.toLowerCase()}`}
            aria-label={`${point.name}, ${kind.toLowerCase()}`}
            className={cn(pin, 'z-20 rounded-full')}
            style={{ left: `${point.x}%`, top: `${point.y}%`, background: layerColor.emergency }}
          >
            {point.type === 'assembly' ? <LifeBuoy size={14} strokeWidth={2.3} /> : <Siren size={14} strokeWidth={2.3} />}
          </button>
        )
      })}

      {layers.fire && data.fireEquipment.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelectPoint({ id: item.id, label: item.name, sublabel: 'Fire equipment' })}
          title={`${item.name}, fire equipment`}
          aria-label={`${item.name}, fire equipment`}
          className={cn(pin, 'z-20 rounded-md')}
          style={{ left: `${item.x}%`, top: `${item.y}%`, background: layerColor.fire }}
        >
          <Flame size={14} strokeWidth={2.3} />
        </button>
      ))}

      {markers.map((marker) => (
        <button
          key={marker.id}
          type="button"
          onClick={() => onSelectPoint({
            id: marker.id, label: marker.name, sublabel: [marker.code, marker.status, marker.location].filter(Boolean).join(', '),
            record: { id: marker.id, type: marker.type, module: marker.module },
          }, marker.zoneId)}
          title={`${marker.code}, ${marker.name}, ${marker.status}`}
          aria-label={`${marker.code} ${marker.name}, ${marker.status}`}
          className={cn(pin, 'z-30 rounded-md hover:z-40')}
          style={{ left: `${marker.x}%`, top: `${marker.y}%`, background: layerColor[markerLayer(marker.type)] }}
        >
          <MarkerIcon type={marker.type} size={14} />
        </button>
      ))}

      {selectedPoint && (
        <div className={cn('absolute inset-x-3 bottom-3 z-40 flex animate-scale-in flex-wrap items-center gap-2.5 rounded-xl border border-line bg-surface py-2 pl-3.5 pr-2 shadow-pop sm:inset-x-auto sm:left-3 sm:max-w-sm', selectedPoint.zone && 'xl:hidden')}>
          <div className="min-w-0 flex-1">
            <div className="truncate text-ui font-semibold text-ink">{selectedPoint.label}</div>
            <div className="truncate text-meta text-ink-2">{selectedPoint.sublabel}</div>
          </div>
          {selectedPoint.record && <Button size="sm" onClick={() => onOpenRecord(selectedPoint.record as { id: string; type: string; module: string })}>Open record</Button>}
          {selectedPoint.gate && onOpenGate && <Button size="sm" onClick={onOpenGate}>Gate dashboard</Button>}
          <IconButton label="Close" onClick={() => onSelectPoint(null)}><X size={16} /></IconButton>
        </div>
      )}
    </div>
  )
}

/** The zone picked on the map: what is open in it, and its records. */
function ZoneDetails({ zone, markers, onOpenRecord }: { zone: SiteZone; markers: SiteMarker[]; onOpenRecord: (record: { id: string; type?: string; module?: string }) => void }) {
  const open = zoneOpenItems(zone)
  const nothing = !open && zone.incidents === 0 && markers.length === 0
  return (
    <Panel title={zone.name} flush aria-label="Zone details">
      <div className="space-y-1.5 px-4 py-3 text-label leading-relaxed text-ink-2 sm:px-5">
        {zone.description && <p>{zone.description}</p>}
        {(zone.incidents > 0 || open) && (
          <p className="text-ink">
            {zone.incidents > 0 && <span className="font-semibold text-critical">{plural(zone.incidents, 'open incident')}</span>}
            {zone.incidents > 0 && open ? ', ' : ''}
            {open}
          </p>
        )}
        {nothing && <p>Nothing is open in this zone.</p>}
      </div>
      {markers.length > 0 && (
        <ul className="muted-scroll max-h-[22rem] divide-y divide-line-soft overflow-y-auto border-t border-line-soft">
          {markers.map((marker) => (
            <li key={marker.id}>
              <button
                type="button"
                onClick={() => onOpenRecord({ id: marker.id, type: marker.type, module: marker.module })}
                className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2 sm:px-5"
              >
                {/* The same mark as the record's pin on the map. */}
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md text-surface" style={{ background: layerColor[markerLayer(marker.type)] }} aria-hidden="true"><MarkerIcon type={marker.type} size={13} /></span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-ui font-semibold leading-snug text-ink">{marker.name}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-meta text-ink-3">{marker.code}</span>
                    <Badge tone={statusTone(marker.status)}>{marker.status}</Badge>
                    {/^(critical|high)$/i.test(marker.priority ?? '') && <Badge tone={priorityTone(marker.priority)}>{marker.priority}</Badge>}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function ProjectFacts({ name, project }: { name: string; project: ProjectSummary | null }) {
  const facts = [
    { label: 'Client', value: project?.client },
    { label: 'Location', value: project?.location },
    { label: 'Project manager', value: project?.manager },
  ].filter((fact): fact is { label: string; value: string } => Boolean(fact.value))
  if (!facts.length) return null
  return (
    <Panel title={name} aria-label="Project facts">
      <dl className="divide-y divide-line-soft text-label">
        {facts.map((fact) => (
          <div key={fact.label} className="flex min-h-10 items-center justify-between gap-4 py-1.5">
            <dt className="shrink-0 text-ink-3">{fact.label}</dt>
            <dd className="min-w-0 text-right font-semibold text-ink">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  )
}
