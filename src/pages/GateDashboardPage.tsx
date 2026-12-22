import { useQuery } from '@tanstack/react-query'
import {
  ArrowDownLeft, ArrowUpRight, Car, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, DoorOpen, FileCheck2, LogIn, LogOut, PackageCheck, QrCode, ScanLine, ShieldAlert, ShieldCheck,
  Truck, UserCheck, UserPlus, Users,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getGate } from '../lib/api'
import type { GateEvent } from '../lib/types'
import { cn, formatDate, formatRelative, formatTime, priorityTone, statusTone, titleCase } from '../lib/utils'
import { Badge, Button, PageHeader, SignMark } from '../components/ui/primitives'
import { KpiCard } from '../components/ui/kpi-card'
import { Avatar, EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { Tabs } from '../components/ui/tabs'

/**
 * Wraps a horizontally scrolling tab bar and fades whichever edge has more tabs behind it, so on a phone it
 * is clear the bar scrolls. The selected tab is scrolled into view when it changes.
 */
function ScrollFade({ active, children }: { active: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const first = useRef(true)

  useEffect(() => {
    const scroller = ref.current?.querySelector<HTMLElement>('[role="tablist"]')
    if (!scroller) return
    const update = () => {
      const left = scroller.scrollLeft > 4
      const right = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 4
      setEdges((current) => (current.left === left && current.right === right ? current : { left, right }))
    }
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [])

  useEffect(() => {
    if (first.current) { first.current = false; return }
    // Bring the chosen tab into view inside the tab strip only. The page itself must not jump.
    const scroller = ref.current?.querySelector<HTMLElement>('[role="tablist"]')
    const tab = scroller?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (!scroller || !tab) return
    const offset = tab.getBoundingClientRect().left - scroller.getBoundingClientRect().left
    scroller.scrollBy({ left: offset - (scroller.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' })
  }, [active])

  const nudge = (direction: -1 | 1) => {
    const scroller = ref.current?.querySelector<HTMLElement>('[role="tablist"]')
    scroller?.scrollBy({ left: direction * scroller.clientWidth * 0.6, behavior: 'smooth' })
  }

  return (
    <div ref={ref} className="relative">
      {children}
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(-1)} className={cn('absolute inset-y-px left-px flex w-12 items-center justify-start rounded-l-lg bg-surface-2 pl-1 text-ink-3 transition-opacity duration-200', edges.left ? 'opacity-100' : 'pointer-events-none opacity-0')}>
        <ChevronLeft size={15} />
      </button>
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(1)} className={cn('absolute inset-y-px right-px flex w-12 items-center justify-end rounded-r-lg bg-surface-2 pr-1 text-ink-3 transition-opacity duration-200', edges.right ? 'opacity-100' : 'pointer-events-none opacity-0')}>
        <ChevronRight size={15} />
      </button>
    </div>
  )
}

export function GateDashboardPage() {
  const { projectId, projects, navigate, openRecord } = useApp()
  const [tab, setTab] = useState('occupancy')
  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => getGate(signal) })
  const data = gateQuery.data
  const activeProject = projects.find((project) => project.id === projectId)
  const readOnlyScope = projectId === 'all'

  if (gateQuery.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader title="Gate control room" description="Who is on site now, what is waiting for approval, and every gate movement today." />
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{[...Array(8)].map((_, index) => <div key={index} className="surface p-4"><Skeleton className="h-3 w-24" /><Skeleton className="mt-3 h-7 w-16" /><Skeleton className="mt-2 h-2.5 w-28" /></div>)}</div>
        <div className="surface p-5"><Skeleton className="h-9 w-72" /><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[...Array(6)].map((_, index) => <Skeleton key={index} className="h-24 rounded-xl" />)}</div></div>
      </div>
    )
  }
  if (gateQuery.isError || !data) {
    return <div className="mt-8"><ErrorState message={(gateQuery.error as Error)?.message ?? 'Gate data could not be loaded.'} onRetry={() => { void gateQuery.refetch() }} /></div>
  }

  const s = data.stats
  const events = data.events
  const denied = events.filter((event) => event.result === 'Denied')
  const kpis = [
    { label: 'Workforce on site', value: `${s.insideWorkers}`, suffix: `/ ${s.totalWorkforce}`, hint: 'Active workers inside', icon: Users, tone: 'info' },
    { label: 'Entries today', value: String(s.entriesToday), hint: 'Granted gate entries', icon: LogIn, tone: 'success' },
    { label: 'Exits today', value: String(s.exitsToday), hint: 'Granted gate exits', icon: LogOut, tone: 'gold' },
    { label: 'Pending approvals', value: String(s.pendingApprovals), hint: 'Passes and visitors waiting', icon: ClipboardList, tone: s.pendingApprovals > 0 ? 'warning' : 'success' },
    { label: 'Refused today', value: String(s.deniedToday), hint: `${s.invalidAlerts} in the recent register`, icon: ShieldAlert, tone: s.deniedToday > 0 ? 'critical' : 'success' },
    { label: 'Visitors inside', value: String(s.insideVisitors), hint: 'Checked in with host', icon: UserCheck, tone: 'violet' },
    { label: 'Vehicles inside', value: String(s.vehiclesInside), hint: `${s.vehicleScheduled} scheduled`, icon: Truck, tone: 'info' },
    { label: 'Material passes pending', value: String(s.materialPending), hint: `${s.materialToday} gate passes in register`, icon: PackageCheck, tone: s.materialPending > 0 ? 'warning' : 'success' },
  ] as const

  return (
    <div className="space-y-5">
      <PageHeader
        title="Gate control room"
        description={`Who is on site now, what is waiting for approval, and every gate movement for ${readOnlyScope ? 'all your projects' : activeProject?.name ?? 'this project'}.`}
        actions={
          <Button variant="secondary" size="md" icon={<UserPlus size={14} />} onClick={() => navigate('worker-registration')}>Register worker</Button>
        }
      />

      {readOnlyScope && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-warning-soft px-3.5 py-2.5 text-label text-ink">
          <SignMark tone="warning" size={14} />You are viewing all projects. Choose one project in the top bar to scan cards or record movements.
        </div>
      )}

      {/* Gate terminal: the one way into the terminal from this page */}
      <section className="surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-4">
          <ScanLine size={24} className="shrink-0 text-ink-3" aria-hidden="true" />
          <div className="min-w-[14rem] flex-1">
            <h2 className="font-display text-title font-semibold text-ink">Gate terminal</h2>
            <p className="mt-1 max-w-[70ch] text-ui leading-relaxed text-ink-2">Scan the QR card or type the ID. The terminal checks identity, induction and permission, then records the entry or exit.</p>
          </div>
          <Button variant="primary" size="lg" icon={<QrCode size={16} />} onClick={() => navigate('worker-entry')} className="w-full shrink-0 sm:w-auto">Open gate terminal</Button>
        </div>
      </section>

      {/* KPI grid */}
      <section className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4" aria-label="Gate indicators">
        {kpis.map((kpi) => {
          const Icon = kpi.icon
          return <KpiCard key={kpi.label} label={kpi.label} value={kpi.value} hint={kpi.hint} icon={<Icon size={16} />} tone={kpi.tone} />
        })}
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        {/* Gate locations */}
        <section className="surface p-4 sm:p-5">
          <div className="mb-3 font-display text-title font-semibold text-ink">Site gates</div>
          {data.gateLocations.length > 0 ? (
            <div className="space-y-2">
              {data.gateLocations.map((location) => (
                <div key={location.id} className="flex items-center gap-3 rounded-lg bg-surface-2 px-3 py-2.5">
                  <span className="shrink-0 text-ink-3"><DoorOpen size={16} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-ui font-bold text-ink">{location.name}</div>
                    <div className="text-meta text-ink-3">{location.type}</div>
                  </div>
                  <Badge tone={statusTone(location.status)} dot>{location.status}</Badge>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-lg bg-surface-2 px-3 py-2.5">
              <span className="shrink-0 text-ink-3"><DoorOpen size={16} /></span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-ui font-bold text-ink">Main Gate</div>
                <div className="text-meta leading-snug text-ink-3">All entries and exits from the gate terminal are recorded here.</div>
              </div>
            </div>
          )}
          <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2.5 text-label leading-relaxed text-ink-2">
            Before letting anyone in, the guard checks their ID card, induction and permission for this project. Anyone turned away is saved in the gate register.
          </div>
        </section>

        {/* Tabs area */}
        <section className="surface overflow-hidden xl:col-span-2">
          <div className="border-b border-line-soft p-3 sm:px-4">
            <ScrollFade active={tab}>
              <Tabs
                value={tab}
                onValueChange={setTab}
                tabs={[
                  { id: 'occupancy', label: 'On site now', count: data.insideWorkerList.length + data.insideVisitorList.length + data.insideVehicleList.length, icon: <Users size={14} /> },
                  { id: 'approvals', label: 'Waiting for approval', count: data.pendingList.length, icon: <ClipboardList size={14} /> },
                  { id: 'register', label: 'Gate register', count: events.length, icon: <FileCheck2 size={13} /> },
                  { id: 'materials', label: 'Material passes', count: data.materials.length, icon: <PackageCheck size={14} /> },
                ]}
              />
            </ScrollFade>
          </div>

          {tab === 'occupancy' && (
            <div className="grid gap-4 p-4 md:grid-cols-2 lg:grid-cols-3">
              <div>
                <div className="mb-2.5 text-label font-semibold text-ink-2">Workers inside ({data.insideWorkerList.length})</div>
                {data.insideWorkerList.length === 0 ? (
                  <EmptyState icon={<UserCheck size={19} />} title="No workers inside" description="Admit an eligible worker from the gate terminal." className="py-6" />
                ) : (
                  <ul className="space-y-2">
                    {data.insideWorkerList.map((worker) => (
                      <li key={worker.id}>
                        <button type="button" onClick={() => openRecord({ id: worker.id, type: worker.type, module: worker.module })} className="flex w-full items-center gap-2.5 rounded-lg bg-surface-2 p-2.5 text-left transition-colors hover:bg-surface-3">
                          <Avatar name={worker.name} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ui font-bold text-ink">{worker.name}</span>
                            <span className="block truncate font-mono text-meta font-semibold text-ink-3">{worker.code}, {worker.trade || 'General'}</span>
                          </span>
                          <span className="shrink-0 text-ink-3"><ArrowDownLeft size={14} /></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <div className="mb-2.5 text-label font-semibold text-ink-2">Visitors inside ({data.insideVisitorList.length})</div>
                {data.insideVisitorList.length === 0 ? (
                  <EmptyState icon={<UserCheck size={19} />} title="No visitors inside" description="Approved visitors appear here after check-in." className="py-6" />
                ) : (
                  <ul className="space-y-2">
                    {data.insideVisitorList.map((visitor) => (
                      <li key={visitor.id}>
                        <button type="button" onClick={() => openRecord({ id: visitor.id, type: visitor.type, module: visitor.module })} className="flex w-full items-start gap-2.5 rounded-lg bg-surface-2 p-2.5 text-left transition-colors hover:bg-surface-3">
                          <span className="shrink-0 text-ink-3"><UserCheck size={15} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ui font-bold text-ink">{visitor.name}</span>
                            <span className="block truncate font-mono text-meta font-semibold text-ink-3">{visitor.code}, {String(visitor.meta?.company ?? 'Visitor')}</span>
                            <span className="mt-0.5 block truncate text-meta text-ink-2">Host {String(visitor.meta?.host ?? 'Reception')}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <div className="mb-2.5 text-label font-semibold text-ink-2">Vehicles inside ({data.insideVehicleList.length})</div>
                {data.insideVehicleList.length === 0 ? (
                  <EmptyState icon={<Car size={19} />} title="No vehicles inside" description="Scheduled and admitted vehicles appear here." className="py-6" />
                ) : (
                  <ul className="space-y-2">
                    {data.insideVehicleList.map((vehicle) => (
                      <li key={vehicle.id}>
                        <button type="button" onClick={() => openRecord({ id: vehicle.id, type: vehicle.type, module: vehicle.module })} className="flex w-full items-start gap-2.5 rounded-lg bg-surface-2 p-2.5 text-left transition-colors hover:bg-surface-3">
                          <span className="shrink-0 text-ink-3"><Truck size={15} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-ui font-bold text-ink">{vehicle.name}</span>
                            <span className="block truncate font-mono text-meta font-semibold text-ink-3">{vehicle.code}, {String(vehicle.meta?.plate ?? '—')}</span>
                            <span className="mt-0.5 block truncate text-meta text-ink-2">Driver {String(vehicle.meta?.driver ?? '—')}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'approvals' && (
            <div>
              {data.pendingList.length === 0 ? (
                <EmptyState icon={<CheckCircle2 size={21} />} title="Nothing waiting for approval" description="Access passes and visitor requests that need a decision will appear here." />
              ) : (
                <ul className="divide-y divide-line-soft">
                  {data.pendingList.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                      <span className="shrink-0 text-ink-3">
                        {item.type === 'visitor' ? <UserCheck size={18} /> : <ShieldCheck size={18} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-ui font-bold text-ink">{item.name}</span>
                          <span className="font-mono text-meta font-bold text-ink">{item.code}</span>
                          <Badge tone="info">{titleCase(item.type)}</Badge>
                        </div>
                        <div className="mt-0.5 truncate text-meta text-ink-3">{item.owner}, {item.location || 'Gate'}, raised {formatDate(item.date)}{item.priority ? `, ${item.priority}` : ''}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge tone={priorityTone(item.priority)}>{item.priority ?? 'Medium'}</Badge>
                        <Button size="md" variant="secondary" icon={<ArrowUpRight size={14} />} onClick={() => openRecord({ id: item.id, type: item.type, module: item.module })}>Review</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="border-t border-line-soft px-4 py-2.5 text-meta text-ink-3 sm:px-5">Open a request to verify evidence and approve, or ask the host to confirm before admitting the visitor.</div>
            </div>
          )}

          {tab === 'register' && (
            <div>
              {events.length === 0 ? (
                <EmptyState icon={<FileCheck2 size={21} />} title="Gate register is empty" description="Scan an ID card at the gate terminal to record the first movement." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line-soft text-meta text-ink-3">
                        <th className="px-4 py-2.5 font-bold sm:px-5">Time</th>
                        <th className="px-3 py-2.5 font-bold">Card</th>
                        <th className="px-3 py-2.5 font-bold">Holder</th>
                        <th className="px-3 py-2.5 font-bold">Movement</th>
                        <th className="px-3 py-2.5 font-bold">Gate and method</th>
                        <th className="px-3 py-2.5 font-bold">Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {events.map((event) => <RegisterRow key={event.id} event={event} />)}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'materials' && (
            <div>
              {data.materials.length === 0 ? (
                <EmptyState icon={<PackageCheck size={21} />} title="No material gate passes" description="Material inward and outward passes for this project will be listed here." />
              ) : (
                <ul className="divide-y divide-line-soft">
                  {data.materials.map((material) => (
                    <li key={material.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                      <span className="shrink-0 text-ink-3"><PackageCheck size={16} /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2"><span className="truncate text-ui font-bold text-ink">{material.name}</span><span className="font-mono text-meta font-bold text-ink">{material.code}</span></div>
                        <div className="mt-0.5 truncate text-meta text-ink-3">{material.owner}, {String(material.meta?.vehicle ?? material.location ?? '—')}, {String(material.meta?.quantity ?? '')}</div>
                      </div>
                      <Badge tone={statusTone(material.status)} dot>{material.status}</Badge>
                      <Button size="md" variant="ghost" icon={<ArrowUpRight size={14} />} onClick={() => openRecord({ id: material.id, type: material.type, module: material.module })}>Open</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>

      {denied.length > 0 && (
        <section className="surface p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-title font-semibold text-ink">Recent refused entries</h2>
            <span className="text-meta text-ink-3">{denied.length} in the recent register</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {denied.slice(0, 6).map((event) => (
              <div key={event.id} className="flex items-start gap-2.5 rounded-lg bg-critical-soft px-3 py-2.5">
                <ShieldAlert size={14} className="mt-0.5 shrink-0 text-critical" />
                <div className="min-w-0">
                  <div className="truncate text-ui font-bold text-ink">{event.name || 'Unknown card'} <span className="font-mono text-meta font-bold text-ink-2">{event.code}</span></div>
                  <div className="mt-0.5 text-meta leading-snug text-ink-2">{event.detail || 'Refused at the gate'}, {event.gate}, {formatRelative(event.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function RegisterRow({ event }: { event: GateEvent }) {
  const denied = event.result === 'Denied'
  return (
    <tr className="border-b border-line-soft last:border-0 hover:bg-surface-2">
      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-meta font-semibold text-ink-2 sm:px-5">{formatTime(event.createdAt)}</td>
      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-meta font-bold text-ink">{event.code}</td>
      <td className="px-3 py-2.5">
        <div className="max-w-[200px] truncate text-ui font-semibold text-ink">{event.name || titleCase(event.kind)}</div>
        <div className="text-meta text-ink-3">{titleCase(event.kind)}</div>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5">
        <span className={cn('inline-flex items-center gap-1 text-label font-bold', 'text-ink')}>
          {event.direction === 'IN' ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}{event.direction === 'IN' ? 'In' : 'Out'}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-label text-ink-2">{event.gate}, {event.method}</td>
      <td className="whitespace-nowrap px-3 py-2.5"><Badge tone={denied ? 'critical' : 'success'} dot>{event.result}</Badge></td>
    </tr>
  )
}
