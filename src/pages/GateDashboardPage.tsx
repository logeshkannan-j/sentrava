import { useQuery } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, ClipboardList, DoorOpen, LogIn, QrCode, ShieldAlert, Users } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getGate } from '../lib/api'
import type { GateEvent, RecordRow } from '../lib/types'
import { cn, formatDate, formatTime, priorityTone, statusTone, titleCase, type Tone } from '../lib/utils'
import { Badge, Button, Panel, PageHeader, RefreshButton } from '../components/ui/primitives'
import { KpiStrip, type KpiItem } from '../components/ui/kpi'
import { Avatar, EmptyState, ErrorState, Skeleton } from '../components/ui/states'
import { SegmentedControl, Tabs } from '../components/ui/tabs'
import { CodeTag } from '../components/workforce/list'

/*
 * The gate control room: who is on site now, what is waiting for a decision, the gate register and material passes.
 *
 * The four lists share one panel. With two or more of them in use they are tabs; while only one has anything in it
 * the panel shows that list under its own name, and a site where nothing has happened yet gets one empty state.
 */

/**
 * Wraps the tab strip, which scrolls sideways on a phone, and puts an arrow on whichever edge has more tabs behind
 * it. The selected tab is scrolled into view when it changes.
 */
function TabScroller({ active, children }: { active: string; children: ReactNode }) {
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
  const arrow = 'absolute inset-y-0 bottom-px z-[1] grid w-9 place-items-center bg-surface text-ink-2 transition-opacity duration-150 hover:text-ink motion-reduce:transition-none'

  return (
    <div ref={ref} className="relative">
      {children}
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(-1)} className={cn(arrow, 'left-0 border-r border-line-soft', edges.left ? 'opacity-100' : 'pointer-events-none opacity-0')}>
        <ChevronLeft size={16} />
      </button>
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(1)} className={cn(arrow, 'right-0 border-l border-line-soft', edges.right ? 'opacity-100' : 'pointer-events-none opacity-0')}>
        <ChevronRight size={16} />
      </button>
    </div>
  )
}

type GateTab = 'occupancy' | 'approvals' | 'register' | 'materials'

const TAB_LABEL: Record<GateTab, string> = {
  occupancy: 'On site now',
  approvals: 'Waiting for approval',
  register: 'Gate register',
  materials: 'Material passes',
}
const TAB_ORDER: GateTab[] = ['occupancy', 'approvals', 'register', 'materials']

const KIND_LABEL: Record<string, string> = { worker: 'Worker', access: 'Gate pass', visitor: 'Visitor', vehicle: 'Vehicle', material: 'Material pass', unknown: 'Unknown card' }
const kindLabel = (kind: string) => KIND_LABEL[kind] ?? titleCase(kind)

/** What the date on a waiting pass means: each register uses it differently (a pass runs out, a visitor arrives). */
const DATE_NOTE: Record<string, string> = { access: 'valid until', visitor: 'visit on', vehicle: 'expected', material: 'moving on' }
const dateNote = (kind: string, date: string) => `${DATE_NOTE[kind] ?? 'due'} ${date}`

const plural = (count: number, word: string) => `${count.toLocaleString('en-IN')} ${word}${count === 1 ? '' : 's'}`
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')
const joined = (parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(', ')
/** Records written by other tools join their parts with dots and dashes; this page uses commas and colons. */
const tidy = (value: string) => value.replace(/\s+·\s+/g, ', ').replace(/\s+[—–]\s+/g, ': ')

/** The time of a gate movement; one from an earlier day carries its date. */
function movementTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  if (date.toDateString() === new Date().toDateString()) return formatTime(value)
  return `${new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' }).format(date)}, ${formatTime(value)}`
}

/** A gate that is open is the normal, safe state; anything else (controlled, closed) is worth a look. */
function gateTone(status: string): Tone {
  if (/^open$/i.test(status.trim())) return 'success'
  if (/closed|locked/i.test(status)) return 'neutral'
  return 'warning'
}

export function GateDashboardPage() {
  const { projectId, navigate, openRecord } = useApp()
  const [tab, setTab] = useState<GateTab>('occupancy')
  const [refusedOnly, setRefusedOnly] = useState(false)
  const listsRef = useRef<HTMLDivElement>(null)
  const gateQuery = useQuery({ queryKey: ['gate', projectId], queryFn: ({ signal }) => getGate(signal) })
  const data = gateQuery.data

  const header = (
    <PageHeader
      title="Gate control room"
      actions={
        <>
          <RefreshButton onClick={() => { void gateQuery.refetch() }} busy={gateQuery.isFetching} />
          <Button variant="primary" icon={<QrCode size={16} />} onClick={() => navigate('worker-entry')}>Open gate terminal</Button>
        </>
      }
    />
  )

  if (gateQuery.isLoading) {
    return (
      <div className="space-y-6">
        {header}
        <KpiStrip items={Array.from({ length: 4 }, (_, index) => ({ id: String(index), label: '', value: 0 }))} columns={4} loading />
        <div className="surface space-y-3 p-5" aria-busy="true">
          <Skeleton className="h-8 w-72 max-w-full" />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-12" />)}</div>
        </div>
      </div>
    )
  }
  if (gateQuery.isError || !data) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState message={(gateQuery.error as Error)?.message ?? 'The gate figures could not be loaded.'} onRetry={() => { void gateQuery.refetch() }} />
      </div>
    )
  }

  const s = data.stats
  const events = data.events
  const refused = events.filter((event) => event.result === 'Denied')
  const groups = [
    { key: 'workers', title: 'Workers', items: data.insideWorkerList },
    { key: 'visitors', title: 'Visitors', items: data.insideVisitorList },
    { key: 'vehicles', title: 'Vehicles', items: data.insideVehicleList },
  ].filter((group) => group.items.length > 0)
  const counts: Record<GateTab, number> = {
    occupancy: groups.reduce((sum, group) => sum + group.items.length, 0),
    approvals: data.pendingList.length,
    register: events.length,
    materials: data.materials.length,
  }
  const inUse = TAB_ORDER.filter((key) => counts[key] > 0)
  const tabbed = inUse.length > 1
  // With one list in use the panel shows that list; with none, the page's one empty state.
  const shown: GateTab = tabbed ? tab : inUse[0] ?? 'occupancy'
  const refusedShown = shown === 'register' && refusedOnly && refused.length > 0
  const shownEvents = refusedShown ? refused : events
  const gateList = data.securityGates.length > 0
    ? data.securityGates.map((entry) => ({ id: entry.id, name: entry.name, type: [entry.area, `radius ${entry.radiusM} m`].filter(Boolean).join(' · '), status: entry.active ? 'Open' : 'Closed' }))
    : data.gateLocations
  const showGates = gateList.length > 1

  const showTab = (next: GateTab, onlyRefused = false) => {
    setTab(next)
    setRefusedOnly(onlyRefused)
    // On a phone the lists are below the figures: bring them up. On a wide screen they are already in view.
    const top = listsRef.current?.getBoundingClientRect().top ?? 0
    if (top > window.innerHeight * 0.6) listsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const jump = (next: GateTab) => (tabbed && counts[next] > 0 ? { onClick: () => showTab(next) } : {})
  const others = joined([s.insideVisitors > 0 && plural(s.insideVisitors, 'visitor'), s.vehiclesInside > 0 && plural(s.vehiclesInside, 'vehicle')]).replace(', ', ' and ')

  const figures: KpiItem[] = [
    {
      id: 'inside', label: 'On site now', value: counts.occupancy, icon: Users, tone: 'info',
      hint: others
        ? `${s.totalWorkforce > 0 ? `${s.insideWorkers} of ${plural(s.totalWorkforce, 'worker')}, ` : ''}${others}`
        : s.totalWorkforce > 0 ? `of ${plural(s.totalWorkforce, 'worker')}` : undefined,
      ...jump('occupancy'), actionLabel: `On site now: ${counts.occupancy}. Show who is on site`,
    },
    {
      id: 'entries', label: 'Entries today', value: s.entriesToday, icon: LogIn, tone: 'info',
      hint: s.exitsToday > 0 ? `${plural(s.exitsToday, 'exit')} today` : undefined,
      ...jump('register'), actionLabel: `Entries today: ${s.entriesToday}. Show the gate register`,
    },
    {
      id: 'approvals', label: 'Waiting for approval', value: s.pendingApprovals, icon: ClipboardList, tone: 'warning',
      ...jump('approvals'), actionLabel: `Waiting for approval: ${s.pendingApprovals}. Show the requests`,
    },
    {
      id: 'refused', label: 'Refused today', value: s.deniedToday, icon: ShieldAlert, tone: 'critical',
      ...(tabbed && refused.length > 0 ? {
        onClick: () => (refusedShown ? setRefusedOnly(false) : showTab('register', true)),
        active: refusedShown,
        actionLabel: `Refused today: ${s.deniedToday}. ${refusedShown ? 'Showing refused entries only. Press to show every movement' : 'Show refused entries only'}`,
      } : {}),
    },
  ]

  const open = (record: RecordRow) => openRecord({ id: record.id, type: record.type, module: record.module })

  let list: ReactNode
  if (inUse.length === 0 || (shown === 'occupancy' && groups.length === 0)) {
    list = <EmptyState icon={<Users size={22} strokeWidth={1.7} />} title="Nobody is on site right now" description="People and vehicles let in at the gate terminal show here until they leave." />
  } else if (shown === 'occupancy') {
    list = (
      <div className="divide-y divide-line-soft">
        {groups.map((group) => (
          <section key={group.key} aria-label={`${group.title} on site`} className="px-2 py-3 sm:px-3">
            <h3 className="px-2 pb-1 text-label font-semibold text-ink-2">{group.title} <span className="tabular font-medium text-ink-3">{group.items.length}</span></h3>
            <ul className="grid gap-x-2 sm:grid-cols-2 xl:grid-cols-3">
              {group.items.map((item) => (
                <li key={item.id} className="min-w-0">
                  <button type="button" onClick={() => open(item)} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2">
                    {group.key === 'workers' && <Avatar name={item.name} size="sm" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ui font-semibold text-ink">{tidy(item.name)}</span>
                      <span className="block truncate text-label text-ink-3">
                        {group.key === 'workers' ? joined([item.code, item.trade || item.owner])
                          : group.key === 'visitors' ? joined([item.code, text(item.meta?.company), text(item.meta?.host) && `host ${text(item.meta?.host)}`])
                            : joined([item.code, !item.name.includes(text(item.meta?.plate)) && text(item.meta?.plate), text(item.meta?.driver) && `driver ${text(item.meta?.driver)}`])}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    )
  } else if (shown === 'approvals') {
    list = data.pendingList.length === 0 ? (
      <EmptyState icon={<ClipboardList size={22} strokeWidth={1.7} />} title="Nothing is waiting for approval" description="Gate passes and visitors that need a decision show here." />
    ) : (
      <ul className="divide-y divide-line-soft">
        {data.pendingList.map((item) => (
          <RecordLine key={item.id} title={tidy(item.name)} code={item.code} detail={joined([kindLabel(item.type), item.owner, item.location, item.date && dateNote(item.type, formatDate(item.date))])}
            badge={/^(high|critical)$/i.test(item.priority ?? '') ? <Badge tone={priorityTone(item.priority)}>{item.priority} priority</Badge> : undefined}
            action="Review" strong onOpen={() => open(item)} />
        ))}
      </ul>
    )
  } else if (shown === 'register') {
    list = events.length === 0 ? (
      <EmptyState icon={<DoorOpen size={22} strokeWidth={1.7} />} title="No gate movements yet" description="Every entry, exit and refusal recorded at the gate terminal is listed here." />
    ) : (
      <>
        {refused.length > 0 && (
          <div className="flex justify-end border-b border-line-soft px-4 py-2.5 sm:px-5">
            <SegmentedControl
              size="sm"
              value={refusedShown ? 'refused' : 'all'}
              onChange={(value) => setRefusedOnly(value === 'refused')}
              options={[{ value: 'all', label: 'All movements' }, { value: 'refused', label: `Refused (${refused.length})` }]}
            />
          </div>
        )}
        {/* A table on a wide screen, one block per movement on a phone. */}
        <div className="hidden md:block">
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead>
              <tr className="bg-surface-2 text-meta text-ink-2">
                <th scope="col" className="h-10 border-b border-line-soft px-5 font-semibold">Time</th>
                <th scope="col" className="h-10 border-b border-line-soft px-3 font-semibold">Name</th>
                <th scope="col" className="h-10 border-b border-line-soft px-3 font-semibold">Card</th>
                <th scope="col" className="h-10 border-b border-line-soft px-3 font-semibold">Gate</th>
                <th scope="col" className="h-10 border-b border-line-soft px-3 pr-5 font-semibold">Movement</th>
              </tr>
            </thead>
            <tbody>
              {shownEvents.map((event) => {
                const cell = 'border-b border-line-soft px-3 py-2.5 align-top'
                return (
                  <tr key={event.id} className="[&:last-child>td]:border-b-0">
                    <td className={cn(cell, 'tabular whitespace-nowrap pl-5 text-label font-semibold text-ink-2')}>{movementTime(event.createdAt)}</td>
                    <td className={cell}>
                      <div className="text-label font-semibold text-ink">{event.name ? tidy(event.name) : kindLabel(event.kind)}</div>
                      <div className="max-w-[28rem] text-meta leading-snug text-ink-3">{event.result === 'Denied' && event.detail ? tidy(event.detail) : kindLabel(event.kind)}</div>
                    </td>
                    <td className={cn(cell, 'whitespace-nowrap font-mono text-label font-semibold text-ink-2')}>{event.code}</td>
                    <td className={cn(cell, 'whitespace-nowrap text-label text-ink-2')}>{joined([event.gate, event.method])}</td>
                    <td className={cn(cell, 'whitespace-nowrap pr-5')}><Movement event={event} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <ul className="divide-y divide-line-soft md:hidden">
          {shownEvents.map((event) => (
            <li key={event.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-ui font-semibold leading-snug text-ink">{event.name ? tidy(event.name) : kindLabel(event.kind)}</span>
                <span className="tabular shrink-0 pt-px text-label font-semibold text-ink-2">{movementTime(event.createdAt)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-ink-3">
                <Movement event={event} />
                <span className="min-w-0">{joined([event.code, event.gate, event.method])}</span>
              </div>
              {event.result === 'Denied' && event.detail && <p className="mt-1 text-label leading-snug text-ink-2">{tidy(event.detail)}</p>}
            </li>
          ))}
        </ul>
      </>
    )
  } else {
    list = data.materials.length === 0 ? (
      <EmptyState icon={<ArrowUpRight size={22} strokeWidth={1.7} />} title="No material passes" description="Passes for material coming in or going out of the site show here." />
    ) : (
      <ul className="divide-y divide-line-soft">
        {data.materials.map((material) => (
          <RecordLine key={material.id} title={tidy(material.name)} code={material.code} detail={joined([material.owner, text(material.meta?.vehicle) || material.location, text(material.meta?.quantity)])}
            badge={<Badge tone={statusTone(material.status)} dot>{material.status}</Badge>} action="Open" onOpen={() => open(material)} />
        ))}
      </ul>
    )
  }

  return (
    <div className="space-y-6">
      {header}

      <KpiStrip items={figures} columns={4} hideWhenEmpty label="Gate figures" />

      <div className={cn('grid items-start gap-5', showGates && 'xl:grid-cols-3')}>
        <div ref={listsRef} className={cn('min-w-0 scroll-mt-24', showGates && 'xl:col-span-2')}>
          {tabbed ? (
            <section className="surface overflow-hidden" aria-label="Gate lists">
              <TabScroller active={tab}>
                <Tabs
                  className="px-2 pt-1 sm:px-3"
                  value={tab}
                  onValueChange={(id) => { setTab(id as GateTab); setRefusedOnly(false) }}
                  tabs={TAB_ORDER.map((id) => ({ id, label: TAB_LABEL[id], count: counts[id] > 0 ? counts[id] : undefined }))}
                />
              </TabScroller>
              {list}
            </section>
          ) : inUse.length === 1 ? (
            <Panel title={TAB_LABEL[shown]} count={counts[shown]} flush>{list}</Panel>
          ) : (
            <section className="surface">{list}</section>
          )}
        </div>

        {showGates && (
          <Panel title="Site gates" flush>
            <ul className="divide-y divide-line-soft">
              {gateList.map((location) => (
                <li key={location.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-ui font-semibold text-ink">{location.name}</div>
                    {location.type && <div className="truncate text-label text-ink-3">{location.type}</div>}
                  </div>
                  <Badge tone={gateTone(location.status)} dot>{location.status}</Badge>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  )
}

/** How a movement ended: in, out, or refused. */
function Movement({ event }: { event: GateEvent }) {
  if (event.result === 'Denied') return <Badge tone="critical">Refused</Badge>
  const inbound = event.direction === 'IN'
  return (
    <span className="inline-flex items-center gap-1 text-label font-semibold text-ink">
      {inbound ? <ArrowDownLeft size={15} className="text-success" aria-hidden="true" /> : <ArrowUpRight size={15} className="text-ink-3" aria-hidden="true" />}
      {inbound ? 'In' : 'Out'}
    </span>
  )
}

/**
 * One record in a list (a request waiting for approval, a material pass). Pressing anywhere on the line opens it:
 * the button at its end is the one control, stretched over the whole line.
 */
function RecordLine({ title, code, detail, badge, action, strong = false, onOpen }: {
  title: string
  code: string
  detail: string
  badge?: ReactNode
  action: string
  /** The line's button is the thing to do next (Review), not just a way in (Open). */
  strong?: boolean
  onOpen: () => void
}) {
  return (
    <li className="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-surface-2 sm:px-5">
      <div className="min-w-0 flex-1 basis-[13rem]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 text-ui font-semibold leading-snug text-ink">{title}</span>
          <CodeTag>{code}</CodeTag>
        </div>
        {detail && <div className="mt-0.5 text-label leading-snug text-ink-3">{detail}</div>}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {badge}
        <Button size="sm" variant={strong ? 'secondary' : 'ghost'} onClick={onOpen} aria-label={`${action} ${title}, ${code}`} className="static after:absolute after:inset-0 after:content-['']">{action}</Button>
      </div>
    </li>
  )
}
