import { useQuery } from '@tanstack/react-query'
import { Bot, CornerDownLeft, EyeOff, FileText, FolderKanban, Moon, ScanLine, Search, Sun, Type, UserPlus, X, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useApp } from '../../lib/app-context'
import { searchRecords } from '../../lib/api'
import { useDebounced } from '../../lib/hooks'
import { canCreateType, canViewNavItem, navByKey, navItemMatches, navKeyForRecord, navLocation, navWorkspaces, quickCreateNavItems, visibleNavItems, type NavItem } from '../../lib/navigation'
import { useTheme, type TextSize } from '../../lib/theme'
import { cn, statusTone } from '../../lib/utils'
import { Badge, IconButton, Kbd } from '../ui/primitives'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog'

/**
 * Results come in groups: recently visited, actions, pages (one group per workspace of the side menu, named as on
 * the rail) and records.
 */
interface PaletteEntry {
  id: string
  /** The group's heading: "Recently visited", "Actions", a workspace's name ("Safety") or "Records". */
  group: string
  label: string
  hint?: string
  /** A reference number shown before the hint, for records that are real documents. */
  code?: string
  icon: LucideIcon
  onSelect: () => void
  /** The page this entry opens, so its code can start loading as soon as the entry is pressed. */
  pageKey?: string
  /** Record status, shown as a badge on record results. */
  status?: string
}

const groupOrder: string[] = ['Recently visited', 'Actions', ...navWorkspaces.map((workspace) => workspace.label), 'Records']

/** How well a page's name fits the words typed: the start of the name first, then anywhere in the name, then other words. */
function pageRank(item: NavItem, q: string) {
  if (!q) return 0
  const label = item.label.toLowerCase()
  if (label.startsWith(q)) return 0
  if (label.includes(q)) return 1
  return 2
}

/** Real documents keep their reference number in results; other records lead with their name only. */
const isDocumentType = (type?: string) => /permit|ncr|incident|gate_pass|^access$|^visitor$/.test(type ?? '')

const textSizeNames: Record<TextSize, string> = { normal: 'normal', large: 'large', larger: 'larger' }

/** The page a record belongs to, when the menu has one. */
function recordPage(record: { type?: string; module?: string }) {
  const key = navKeyForRecord(record)
  return key !== 'dashboard' ? navByKey[key] : undefined
}

/**
 * The search box behind Ctrl K: find a page, a record or something to do.
 * The app only loads this file when the box is first needed.
 */
export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, paletteSeed } = useApp()
  return (
    <Dialog open={paletteOpen} onOpenChange={setPaletteOpen}>
      {/* The body is created each time the box opens, so it always starts from the words it was opened with. */}
      {paletteOpen && <PaletteBody key={paletteSeed} seed={paletteSeed} />}
    </Dialog>
  )
}

function PaletteBody({ seed }: { seed: string }) {
  const { setPaletteOpen, projects, projectId, setProjectId, navigate, activeNav, recentNav, openQuickCreate, openAI, lockWorkspace, openRecord, context, warmPage } = useApp()
  const { resolvedTheme, setTheme, textSize, setTextSize } = useTheme()
  const [query, setQuery] = useState(seed)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const debounced = useDebounced(query.trim(), 220)
  const validQuery = debounced.length >= 2

  const recordSearch = useQuery({
    queryKey: ['palette-records', debounced, projectId],
    queryFn: ({ signal }) => searchRecords(debounced, signal),
    enabled: validQuery,
    staleTime: 5000,
  })

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase()
    const matches = (...values: Array<string | undefined>) => !q || values.some((value) => value?.toLowerCase().includes(q))
    const result: PaletteEntry[] = []

    // Recently visited: only before anything is typed.
    if (!q) {
      recentNav
        .map((key) => navByKey[key])
        .filter((item) => item && item.key !== activeNav && canViewNavItem(item, context))
        .slice(0, 4)
        .forEach((item) => result.push({ id: `recent-${item.key}`, group: 'Recently visited', label: item.label, hint: item.description, icon: item.icon, pageKey: item.key, onSelect: () => navigate(item.key) }))
    }

    // Actions: only what this person is allowed to do.
    const canRegisterWorker = canViewNavItem(navByKey['worker-registration'], context) && canCreateType('worker', context)
    const actions: PaletteEntry[] = [
      ...quickCreateNavItems(context).map((item): PaletteEntry => ({ id: `create-${item.key}`, group: 'Actions', label: item.create!.label, hint: `Adds to ${item.label}`, icon: item.icon, onSelect: () => openQuickCreate(item.create!) })),
      ...(canRegisterWorker ? [{ id: 'action-worker', group: 'Actions', label: 'Register a new worker', hint: 'Step by step, ending with a printed ID card', icon: UserPlus, onSelect: () => navigate('worker-registration') } satisfies PaletteEntry] : []),
      ...(context?.canUseGate ? [{ id: 'action-gate', group: 'Actions', label: 'Open the gate terminal', hint: 'Scan an ID card or type the number', icon: ScanLine, onSelect: () => navigate('worker-entry') } satisfies PaletteEntry] : []),
      { id: 'action-ai', group: 'Actions', label: 'Ask Biggie', hint: 'Ask the safety assistant about this project', icon: Bot, onSelect: () => openAI() },
      { id: 'action-theme', group: 'Actions', label: resolvedTheme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme', hint: 'Display', icon: resolvedTheme === 'dark' ? Sun : Moon, onSelect: () => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark') },
      { id: 'action-lock', group: 'Actions', label: 'Hide screen', hint: 'Hides this screen from people nearby', icon: EyeOff, onSelect: lockWorkspace },
    ]
    if (q) {
      // Text size is found by searching; the account menu shows all three choices.
      (['normal', 'large', 'larger'] as TextSize[]).filter((size) => size !== textSize).forEach((size) => {
        actions.push({ id: `action-text-${size}`, group: 'Actions', label: `Use ${textSizeNames[size]} text`, hint: 'Display, text size, bigger or smaller letters', icon: Type, onSelect: () => setTextSize(size) })
      })
      // Switching project (the project already open is not offered).
      projects.filter((project) => project.id !== projectId && matches(project.name, project.code, project.location)).slice(0, 3).forEach((project) => {
        result.push({ id: `project-${project.id}`, group: 'Actions', label: `Switch to ${project.name}`, hint: project.location || 'Project', icon: FolderKanban, onSelect: () => setProjectId(project.id) })
      })
    }
    result.push(...actions.filter((entry) => matches(entry.label, entry.hint)).slice(0, q ? 8 : 5))

    // Pages this person can open, the best fits first, each listed under its workspace.
    visibleNavItems(context)
      .filter((item) => navItemMatches(item, q))
      .map((item, order) => ({ item, order, rank: pageRank(item, q) }))
      .sort((a, b) => a.rank - b.rank || a.order - b.order)
      .slice(0, q ? 8 : 5)
      .forEach(({ item }) => {
        const where = navLocation(item.key)
        result.push({ id: `nav-${item.key}`, group: where.workspaceLabel, label: item.label, hint: q ? item.description : where.sectionLabel, icon: item.icon, pageKey: item.key, onSelect: () => navigate(item.key) })
      })

    if (validQuery && recordSearch.data?.records.length) {
      recordSearch.data.records.slice(0, 6).forEach((record) => {
        const page = recordPage(record)
        result.push({
          id: `record-${record.id}`, group: 'Records', label: record.name, hint: page?.label ?? record.module, code: isDocumentType(record.type) ? record.code : undefined, status: record.status,
          icon: page?.icon ?? FileText,
          onSelect: () => openRecord({ id: record.id, type: record.type, module: record.module, status: record.status }),
        })
      })
    }
    return result
  }, [query, resolvedTheme, textSize, projects, projectId, validQuery, recordSearch.data, navigate, activeNav, recentNav, openQuickCreate, openAI, lockWorkspace, openRecord, setProjectId, setTheme, setTextSize, context])

  // Entries in the order they are shown, group by group, so the arrow keys follow the screen.
  const grouped = useMemo(() => groupOrder
    .map((group) => ({ group, items: entries.filter((entry) => entry.group === group) }))
    .filter((section) => section.items.length > 0), [entries])
  const groupId = (group: string) => `palette-group-${group.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  const ordered = useMemo(() => grouped.flatMap((section) => section.items), [grouped])
  const activeEntry = ordered[Math.min(activeIndex, ordered.length - 1)] as PaletteEntry | undefined

  const run = (entry?: PaletteEntry) => {
    if (!entry) return
    setPaletteOpen(false)
    entry.onSelect()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((index) => (ordered.length ? (Math.min(index, ordered.length - 1) + 1) % ordered.length : 0)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => (ordered.length ? (Math.min(index, ordered.length - 1) - 1 + ordered.length) % ordered.length : 0)) }
    else if (event.key === 'Enter') { event.preventDefault(); run(activeEntry) }
  }

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const searching = validQuery && recordSearch.isFetching
  const scopeName = projectId === 'all' ? 'all projects' : projects.find((project) => project.id === projectId)?.name ?? 'this project'

  return (
    <DialogContent
      variant="palette"
      hideClose
      className="top-[6vh] flex max-h-[84dvh] flex-col sm:top-[11vh] sm:max-h-[76dvh]"
      aria-describedby={undefined}
      onOpenAutoFocus={(event) => { event.preventDefault(); inputRef.current?.focus({ preventScroll: true }) }}
    >
      <DialogTitle className="sr-only">Search pages, records and actions</DialogTitle>
      <div className="flex shrink-0 items-center gap-3 border-b border-line pl-4 pr-2 sm:pr-4">
        <Search size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActiveIndex(0) }}
          onKeyDown={onKeyDown}
          placeholder="Search for a page, a worker or a permit"
          className="h-14 w-full min-w-0 bg-transparent text-lead text-ink outline-none placeholder:text-ink-3"
          aria-label="Search for a page, a record or an action"
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls="palette-results"
          aria-activedescendant={activeEntry ? `palette-${activeEntry.id}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <span className="hidden shrink-0 sm:block"><Kbd>Esc</Kbd></span>
        <DialogClose asChild><IconButton label="Close search" className="shrink-0 sm:hidden"><X size={19} aria-hidden="true" /></IconButton></DialogClose>
      </div>

      <div ref={listRef} id="palette-results" role="listbox" aria-label="Results" className="muted-scroll min-h-0 flex-1 overflow-y-auto p-2">
        {grouped.length === 0 && (
          <div className="px-3 py-8">
            <div className="text-body font-semibold text-ink">{searching ? 'Searching…' : `Nothing found for “${query.trim()}”`}</div>
            {!searching && <p className="mt-1 text-ui leading-relaxed text-ink-2">Try a worker’s name, a permit number or the name of a page, such as “inspections”.</p>}
          </div>
        )}
        {grouped.map((section) => (
          <div key={section.group} role="group" aria-labelledby={groupId(section.group)} className="mb-1 last:mb-0">
            <div id={groupId(section.group)} className="px-2.5 pb-1 pt-2.5 text-meta font-semibold text-ink-3">{section.group}</div>
            {section.items.map((entry) => {
              const index = ordered.indexOf(entry)
              const active = entry === activeEntry
              const Icon = entry.icon
              // Only a record needs a second line (its number and register): a page or an action is its name.
              const detail = entry.group === 'Records' && Boolean(entry.hint || entry.code)
              return (
                <div
                  key={entry.id}
                  id={`palette-${entry.id}`}
                  role="option"
                  aria-selected={active}
                  onPointerMove={() => { if (!active) setActiveIndex(index) }}
                  onPointerDown={() => { if (entry.pageKey) warmPage(entry.pageKey) }}
                  onClick={() => run(entry)}
                  className={cn('flex cursor-pointer items-center gap-3 rounded-md px-2.5', detail ? 'min-h-12 py-1.5' : 'min-h-10 py-1', active && 'bg-surface-3')}
                >
                  <Icon size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-semibold text-ink">{entry.label}</span>
                    {detail && (
                      <span className="flex min-w-0 gap-2 text-meta text-ink-2">
                        {entry.code && <span className="tabular shrink-0 font-semibold">{entry.code}</span>}
                        {entry.hint && <span className="truncate">{entry.hint}</span>}
                      </span>
                    )}
                  </span>
                  {entry.status && <Badge tone={statusTone(entry.status)} className="shrink-0">{entry.status}</Badge>}
                  {active && <CornerDownLeft size={15} className="hidden shrink-0 text-ink-3 sm:block" aria-hidden="true" />}
                </div>
              )
            })}
          </div>
        ))}
        {searching && grouped.length > 0 && <div role="status" className="px-2.5 py-2 text-meta text-ink-3">Searching records…</div>}
        {validQuery && recordSearch.isError && (
          <div role="alert" className="px-2.5 py-2 text-label text-critical">
            {/npm run|dev:full|unavailable|did not respond|failed to fetch/i.test((recordSearch.error as Error).message) ? 'Records can’t be searched right now. Try again in a moment.' : `Records could not be searched: ${(recordSearch.error as Error).message}`}
          </div>
        )}
      </div>

      {/* Which project is being searched matters only when there is more than one. */}
      {projects.length > 1 && (
        <div className="shrink-0 truncate border-t border-line-soft px-4 py-2.5 text-meta text-ink-3">Searching in {scopeName}</div>
      )}
    </DialogContent>
  )
}
