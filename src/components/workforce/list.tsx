import { ChevronDown, Search, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ProjectSummary } from '../../lib/types'
import { cn } from '../../lib/utils'
import { MoreMenu } from '../ui/menu'
import { Button, SignMark } from '../ui/primitives'
import { Skeleton } from '../ui/states'

/*
 * Registers for the people pages (staff, security team, ID card control, induction documents).
 *
 * A register is ONE panel, drawn like the app's DataTable: a toolbar row (search and filters), the column names
 * on one hairline, then the rows divided by hairlines. Rows are flat lines, never cards inside the panel. A row
 * holds at most one button (the thing to do with it); everything else is in its RowMenu. An empty register
 * leaves the toolbar and the column names out and shows one empty state.
 */

export function RegisterPanel({ toolbar, children, footer, className, label, header }: {
  toolbar?: ReactNode
  /** Column names for wide screens (a RegisterHead). */
  header?: ReactNode
  children: ReactNode
  /** A line under the rows. It takes no room while it has nothing to say (a ShowingLine with every row on show). */
  footer?: ReactNode
  className?: string
  label?: string
}) {
  return (
    <section aria-label={label} className={cn('surface overflow-hidden', className)}>
      {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-3 py-3 sm:px-4">{toolbar}</div>}
      {header}
      <div>{children}</div>
      {footer && <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line-soft px-4 py-2 text-label text-ink-2 empty:hidden sm:px-5">{footer}</div>}
    </section>
  )
}

/** Column names over the rows on wide screens. Give it the same grid template as the rows. */
export function RegisterHead({ columns, className }: { columns: Array<{ label: string; className?: string }>; className?: string }) {
  return (
    <div className={cn('hidden h-11 items-center gap-4 border-b border-line px-5 text-meta font-semibold text-ink-3 lg:grid', className)} aria-hidden="true">
      {columns.map((column, index) => <span key={`${column.label}-${index}`} className={column.className}>{column.label}</span>)}
    </div>
  )
}

/**
 * "4 of 9 people" with a way back to everything, for a list that a filter has narrowed. While every row is on
 * show it draws nothing: the rows can be counted by looking.
 */
export function ShowingLine({ shown, total, noun, extra, onShowAll }: { shown: number; total: number; noun: string; extra?: string; onShowAll?: () => void }) {
  if (shown >= total && !onShowAll) return null
  return (
    <>
      <span>
        <span className="tabular font-semibold text-ink">{shown}</span> of <span className="tabular font-semibold text-ink">{total}</span> {noun}{extra ? `, ${extra}` : ''}
      </span>
      {onShowAll && <Button variant="ghost" size="xs" onClick={onShowAll}>Show all</Button>}
    </>
  )
}

/** A search box with a clear button, the size of the one in the app's tables. A hand QR scanner can type into it too. */
export function SearchField({ value, onChange, placeholder, label, className, autoFocus }: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label: string
  className?: string
  autoFocus?: boolean
}) {
  return (
    <label className={cn('relative block min-w-0', className)}>
      <span className="sr-only">{label}</span>
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        className="field h-10 min-h-0 w-full py-0 pl-9 pr-10 text-ui"
      />
      {value && (
        <button type="button" onClick={() => onChange('')} className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink" aria-label="Clear search">
          <X size={15} />
        </button>
      )}
    </label>
  )
}

/** The "more" button at the end of a row: Edit, Remove and other less common actions. The app's one overflow menu. */
export function RowMenu({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <MoreMenu label={label} className={className}>{children}</MoreMenu>
}

/** A record code (staff code, worker ID) in fixed-width figures. */
export function CodeTag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex shrink-0 items-center rounded-sm bg-surface-3 px-1.5 font-mono text-meta font-semibold leading-6 text-ink-2', className)}>{children}</span>
}

/**
 * One line that asks for a project, with the first few projects as buttons. Shown when the project switcher is on
 * "all projects" and the page needs one project to work on.
 */
export function ProjectScopeNotice({ title, children, projects, onPick, limit = 4 }: {
  title: string
  children?: ReactNode
  projects: ProjectSummary[]
  onPick: (id: string) => void
  limit?: number
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-tile-warning px-3.5 py-2.5 text-ui leading-snug" role="status">
      <div className="flex min-w-0 flex-1 basis-64 gap-2.5">
        <SignMark tone="warning" size={12} className="mt-[0.3rem]" />
        <p className="min-w-0 text-ink-2">
          <span className="font-semibold text-ink">{title}{children && !/[.!?:]$/.test(title) ? '.' : ''}</span>
          {children ? <> {children}</> : null}
        </p>
      </div>
      {projects.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {projects.slice(0, limit).map((project) => (
            <Button key={project.id} size="sm" variant="secondary" onClick={() => onPick(project.id)}>{project.name}</Button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Help for an administrator that stays folded until someone wants it. Not for working pages: put it last, if at all. */
export function HowItWorks({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <details className={cn('group', className)}>
      <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-md px-2 text-label font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown size={15} className="transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-1 max-w-[80ch] px-2 pb-1 text-label leading-relaxed text-ink-2">{children}</div>
    </details>
  )
}

/** Placeholder rows while a register loads. */
export function RowsSkeleton({ rows = 5, photo = false }: { rows?: number; photo?: boolean }) {
  return (
    <div className="divide-y divide-line-soft" aria-busy="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
          <Skeleton className={photo ? 'aspect-[4/5] w-10 shrink-0' : 'size-10 shrink-0'} />
          <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-4 w-44 max-w-full" /><Skeleton className="h-3 w-64 max-w-full" /></div>
          <Skeleton className="hidden h-6 w-24 sm:block" />
          <Skeleton className="hidden h-9 w-28 md:block" />
        </div>
      ))}
    </div>
  )
}

/** A label and a value in a row's detail area. */
export function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-meta font-semibold text-ink-3">{label}</dt>
      <dd className="mt-0.5 break-words text-ui text-ink">{children}</dd>
    </div>
  )
}
