import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight, Building2, CornerDownLeft, EyeOff, FilePlus2, FileText, FolderKanban, Moon, Search, Sparkles, Sun, UserPlus, Building, ScanLine,
} from 'lucide-react'
import { createElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../../lib/app-context'
import { searchRecords } from '../../lib/api'
import { useDebounced } from '../../lib/hooks'
import { canCreateType, canViewNavItem, navByKey, navGroups, navKeyForRecord, quickCreateNavItems, visibleNavItems, type NavItem } from '../../lib/navigation'
import { useTheme } from '../../lib/theme'
import { cn, statusTone } from '../../lib/utils'
import { Badge } from '../ui/primitives'
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog'

interface PaletteEntry {
  id: string
  group: string
  label: string
  hint?: string
  icon: ReactNode
  onSelect: () => void
  badge?: string
  /** Record status, shown as a badge on record results. */
  status?: string
}

/** Real documents keep their reference number in results; other records lead with their name only. */
const isDocumentType = (type?: string) => /permit|ncr|incident|gate_pass|^access$|^visitor$/.test(type ?? '')

/** The record's module icon from the navigation. */
function recordIcon(record: { type?: string; module?: string }) {
  const key = navKeyForRecord(record)
  const item = key !== 'dashboard' ? navByKey[key] as NavItem | undefined : undefined
  return createElement(item ? item.icon : FileText, { size: 15 })
}

const groupOrder = ['Quick actions', 'Navigate', 'Records']

export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, paletteSeed, projects, projectId, setProjectId, navigate, openQuickCreate, openAI, lockWorkspace, openRecord, context } = useApp()
  const { resolvedTheme, setTheme } = useTheme()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const debounced = useDebounced(query.trim(), 220)
  const validQuery = debounced.length >= 2

  useEffect(() => {
    if (paletteOpen) {
      setQuery(paletteSeed ?? '')
      setActiveIndex(0)
      window.setTimeout(() => inputRef.current?.focus(), 30)
    }
  }, [paletteOpen, paletteSeed])

  const recordSearch = useQuery({
    queryKey: ['palette-records', debounced, projectId],
    queryFn: ({ signal }) => searchRecords(debounced, signal),
    enabled: paletteOpen && validQuery,
    staleTime: 5000,
  })

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase()
    const matches = (...values: Array<string | undefined>) => !q || values.some((value) => value?.toLowerCase().includes(q))
    const result: PaletteEntry[] = []

    // Quick actions — only show create actions this role is allowed to perform.
    const canRegisterWorker = canViewNavItem(navByKey['worker-registration'], context) && canCreateType('worker', context)
    const canLaunchGate = Boolean(context?.canUseGate)
    const actions: PaletteEntry[] = [
      ...quickCreateNavItems(context).map((item) => ({
        id: `create-${item.key}`, group: 'Quick actions', label: `${item.create!.label}`, hint: `Add to ${item.label}`, badge: 'Create',
        icon: <FilePlus2 size={15} />, onSelect: () => openQuickCreate(item.create!),
      })),
      ...(canRegisterWorker ? [{ id: 'action-worker', group: 'Quick actions', label: 'Register new worker', hint: '8-step onboarding & digital ID', icon: <UserPlus size={15} />, onSelect: () => navigate('worker-registration') }] : []),
      ...(canLaunchGate ? [{ id: 'action-gate', group: 'Quick actions', label: 'Launch gate terminal', hint: 'Scan QR or enter ID', icon: <ScanLine size={15} />, onSelect: () => navigate('worker-entry') }] : []),
      { id: 'action-ai', group: 'Quick actions', label: 'Ask Biggie', hint: 'Live project intelligence', icon: <Sparkles size={15} className="text-gold" />, onSelect: () => openAI() },
      { id: 'action-theme', group: 'Quick actions', label: resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', hint: 'Appearance', icon: resolvedTheme === 'dark' ? <Sun size={15} /> : <Moon size={15} />, onSelect: () => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark') },
      { id: 'action-lock', group: 'Quick actions', label: 'Hide screen', hint: 'Hide this screen from people nearby', icon: <EyeOff size={15} />, onSelect: lockWorkspace },
    ]
    result.push(...actions.filter((entry) => matches(entry.label, entry.hint)).slice(0, 8))

    // Project switching (the project already open is not offered)
    if (q) {
      projects.filter((project) => project.id !== projectId && matches(project.name, project.code, project.location)).slice(0, 3).forEach((project) => {
        result.push({ id: `project-${project.id}`, group: 'Quick actions', label: `Switch to ${project.name}`, hint: project.location ?? 'Project', icon: <FolderKanban size={15} />, onSelect: () => setProjectId(project.id) })
      })
    }

    // Navigation — scoped to destinations this role can open.
    const navMatches = visibleNavItems(context).filter((item) => matches(item.label, item.description, item.group)).slice(0, q ? 8 : 6)
    navMatches.forEach((item: NavItem) => {
      const groupLabel = navGroups.find((group) => group.id === item.group)?.label ?? item.group
      result.push({ id: `nav-${item.key}`, group: 'Navigate', label: item.label, hint: groupLabel, icon: <item.icon size={15} />, onSelect: () => navigate(item.key) })
    })

    if (validQuery && recordSearch.data?.records.length) {
      recordSearch.data.records.slice(0, 6).forEach((record) => {
        result.push({
          id: `record-${record.id}`, group: 'Records', label: record.name, hint: isDocumentType(record.type) ? `${record.code} · ${record.module}` : record.module, status: record.status,
          icon: recordIcon(record),
          onSelect: () => openRecord({ id: record.id, type: record.type, module: record.module }),
        })
      })
    }
    return result
  }, [query, resolvedTheme, projects, projectId, validQuery, recordSearch.data, navigate, openQuickCreate, openAI, lockWorkspace, openRecord, setProjectId, setTheme, context])

  useEffect(() => { setActiveIndex(0) }, [query, recordSearch.data])

  const grouped = useMemo(() => {
    const map = new Map<string, PaletteEntry[]>()
    entries.forEach((entry) => { map.set(entry.group, [...(map.get(entry.group) ?? []), entry]) })
    return groupOrder.filter((group) => map.has(group)).map((group) => ({ group, items: map.get(group)! }))
  }, [entries])

  const run = (entry?: PaletteEntry) => {
    if (!entry) return
    setPaletteOpen(false)
    entry.onSelect()
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((index) => entries.length ? (index + 1) % entries.length : 0) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((index) => entries.length ? (index - 1 + entries.length) % entries.length : 0) }
    else if (event.key === 'Enter') { event.preventDefault(); run(entries[activeIndex]) }
  }

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  let runningIndex = -1

  return (
    <Dialog open={paletteOpen} onOpenChange={setPaletteOpen}>
      <DialogContent variant="palette" hideClose className="top-[8vh] max-h-[78dvh] sm:top-[11vh]" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Universal search and command palette</DialogTitle>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={17} className="shrink-0 text-gold" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search records, jump to a module, or run an action…"
            className="h-14 w-full bg-transparent text-[14px] font-medium text-ink outline-none placeholder:text-ink-3"
            aria-label="Search records, modules and actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={entries[activeIndex] ? `palette-${entries[activeIndex].id}` : undefined}
          />
          <kbd className="hidden shrink-0 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-ink-3 sm:block">ESC</kbd>
        </div>

        <div ref={listRef} id="palette-results" role="listbox" className="muted-scroll max-h-[54dvh] overflow-y-auto p-2">
          {grouped.length === 0 && (
            <div className="px-4 py-10 text-center">
              <div className="mx-auto mb-3 grid size-10 place-items-center rounded-xl border border-line bg-surface-2 text-ink-3"><Search size={17} /></div>
              <div className="text-[13px] font-bold text-ink">No results for “{query}”</div>
              <p className="mt-1 text-[11.5px] text-ink-2">Try a worker name, permit number, module name or action like “create observation”.</p>
              {validQuery && recordSearch.isFetching && <p className="mt-2 text-[11px] text-ink-3">Searching project records…</p>}
            </div>
          )}
          {grouped.map((section) => (
            <div key={section.group} className="mb-1.5 last:mb-0">
              <div className="px-2.5 pb-1 pt-2 text-[9.5px] font-extrabold uppercase tracking-[0.16em] text-ink-3">{section.group}</div>
              {section.items.map((entry) => {
                runningIndex += 1
                const index = runningIndex
                const active = index === activeIndex
                return (
                  <button
                    key={entry.id}
                    id={`palette-${entry.id}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-active={active || undefined}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => run(entry)}
                    className={cn('flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors', active ? 'bg-gold-soft' : 'hover:bg-surface-2')}
                  >
                    <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg border', active ? 'border-gold-bright/40 bg-surface text-gold' : 'border-line bg-surface-2 text-ink-2')}>{entry.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-semibold text-ink">{entry.label}</span>
                      {entry.hint && <span className="block truncate text-[10.5px] text-ink-3">{entry.hint}</span>}
                    </span>
                    {entry.status && <Badge tone={statusTone(entry.status)}>{entry.status}</Badge>}
                    {entry.badge && <Badge tone="gold">{entry.badge}</Badge>}
                    {active && <CornerDownLeft size={13} className="shrink-0 text-gold" />}
                  </button>
                )
              })}
            </div>
          ))}
          {validQuery && recordSearch.isFetching && grouped.length > 0 && (
            <div className="flex items-center gap-2 px-3 py-2 text-[11px] text-ink-3"><span className="size-3 rounded-full border-2 border-ink-3 border-t-gold animate-spin" />Searching records…</div>
          )}
          {validQuery && recordSearch.isError && <div className="px-3 py-2 text-[11px] text-critical">{/npm run|dev:full|unavailable|did not respond|failed to fetch/i.test((recordSearch.error as Error).message) ? 'Record search isn’t available right now. Try again in a moment.' : `Record search failed: ${(recordSearch.error as Error).message}`}</div>}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line bg-surface-2/60 px-4 py-2.5 text-[10px] font-medium text-ink-3">
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1"><kbd className="rounded border border-line bg-surface px-1 font-mono text-[9px]">↑</kbd><kbd className="rounded border border-line bg-surface px-1 font-mono text-[9px]">↓</kbd> navigate</span>
            <span className="flex items-center gap-1"><kbd className="rounded border border-line bg-surface px-1 font-mono text-[9px]">↵</kbd> open</span>
          </span>
          <span className="hidden items-center gap-1.5 sm:flex"><ArrowRight size={11} /> Searching {projectId === 'all' ? 'all projects' : 'this project'} · {projectId === 'all' ? <Building size={11} /> : <Building2 size={11} />} {projectId === 'all' ? `${projects.length} projects` : projects.find((project) => project.id === projectId)?.name ?? projectId}</span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
