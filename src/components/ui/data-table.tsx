import {
  flexRender, type ColumnVisibilityState, type RowData, type RowSelectionState, type SortingState,
} from '@tanstack/react-table'
import {
  getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useLegacyTable,
  type LegacyColumnDef,
} from '@tanstack/react-table/legacy'
import {
  ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, Search, SearchX, SlidersHorizontal, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { Button, IconButton } from './primitives'
import { Checkbox } from './controls'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './menu'
import { Tooltip } from './controls'
import { EmptyState, Skeleton } from './states'

/*
 * The app's list of records: one toolbar row (search and filters on the left; export and a "table options" menu on
 * the right), a table with a header row that stays in view while the rows scroll, and paging when there is more than
 * one page. On phones each row becomes a card. Rows can be ticked only where the page offers something to do with
 * ticked rows (`bulkActions`).
 *
 * Column `meta` (all optional):
 *   align       'right' | 'center'
 *   label       the column's name where its header is not plain text (the Columns menu, the phone card)
 *   className   extra classes for the cells
 *   mobile      how the column shows in the phone card:
 *                 'eyebrow' a small line above the title (a reference number)
 *                 'primary' the card's title
 *                 'inline'  in a row of small items under the title, without a label (status, priority)
 *                 'action'  top right of the card (a row menu)
 *               Columns without it show as label and value pairs, as before.
 *   mobileHidden  leave the column out of the phone card
 */

const PAGE_SIZES = [8, 15, 25, 50]

type ColumnMeta = {
  align?: 'right' | 'center'
  label?: string
  className?: string
  mobile?: 'eyebrow' | 'primary' | 'inline' | 'action'
  mobileHidden?: boolean
}

export interface DataTableProps<TData extends RowData> {
  data: TData[]
  columns: LegacyColumnDef<TData, any>[]
  getRowId: (row: TData, index: number) => string
  tableId: string
  search?: string
  onSearchChange?: (value: string) => void
  searchPlaceholder?: string
  filters?: ReactNode
  toolbarActions?: ReactNode
  onExport?: (rows: TData[], selected: boolean) => void
  exportLabel?: string
  bulkActions?: (rows: TData[], clear: () => void) => ReactNode
  onRowClick?: (row: TData) => void
  rowClassName?: (row: TData) => string
  emptyTitle?: string
  emptyDescription?: string
  emptyAction?: ReactNode
  loading?: boolean
  initialSort?: SortingState
  initialPageSize?: number
  hideSearch?: boolean
  /** Tick boxes on the rows. Left out, they show only when `bulkActions` is given. */
  enableSelection?: boolean
  compact?: boolean
  className?: string
  /** A band at the top of the panel, above the toolbar: for example how the rows split by status. */
  summary?: ReactNode
  /**
   * The list holds nothing at all (not just nothing that matches the search or filters): draw only the empty
   * state, without a toolbar or column headings. The page knows this; the table cannot.
   */
  blank?: boolean
}

function readVisibility(key: string): ColumnVisibilityState {
  try {
    const raw = window.localStorage.getItem(`sentrava.columns.${key}`)
    if (raw) return JSON.parse(raw) as ColumnVisibilityState
  } catch { /* ignore */ }
  return {}
}

export function DataTable<TData extends RowData>({
  data, columns, getRowId, tableId, search, onSearchChange, searchPlaceholder = 'Search records…', filters, toolbarActions,
  onExport, exportLabel = 'Export', bulkActions, onRowClick, rowClassName, emptyTitle = 'No records found', emptyDescription,
  emptyAction, loading = false, initialSort, initialPageSize = 8, hideSearch = false, enableSelection: selectionProp, compact = false, className, summary, blank = false,
}: DataTableProps<TData>) {
  const enableSelection = selectionProp ?? Boolean(bulkActions)
  const [internalSearch, setInternalSearch] = useState('')
  const query = search ?? internalSearch
  const setQuery = (value: string) => { if (onSearchChange) onSearchChange(value); else setInternalSearch(value) }

  const [sorting, setSorting] = useState<SortingState>(initialSort ?? [])
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>(() => readVisibility(tableId))
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: initialPageSize })
  const [dense, setDense] = useState(compact)
  const lastQuery = useRef(query)

  const allColumns = useMemo<LegacyColumnDef<TData, any>[]>(() => {
    if (!enableSelection) return columns
    const selectColumn: LegacyColumnDef<TData, any> = {
      id: 'select',
      size: 44,
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? 'indeterminate' : false}
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(Boolean(value))}
          aria-label="Select all rows on this page"
        />
      ),
      cell: ({ row }) => (
        <span onClick={(event) => event.stopPropagation()} className="inline-flex">
          <Checkbox
            checked={row.getIsSelected()}
            disabled={!row.getCanSelect()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={`Select row ${row.index + 1}`}
          />
        </span>
      ),
    }
    return [selectColumn, ...columns]
  }, [columns, enableSelection])

  const table = useLegacyTable<TData>({
    data,
    columns: allColumns,
    state: { sorting, rowSelection, columnVisibility, globalFilter: query, pagination },
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    onColumnVisibilityChange: (updater) => {
      setColumnVisibility((current) => {
        const next = typeof updater === 'function' ? updater(current) : updater
        try { window.localStorage.setItem(`sentrava.columns.${tableId}`, JSON.stringify(next)) } catch { /* ignore */ }
        return next
      })
    },
    onPaginationChange: setPagination,
    onGlobalFilterChange: setQuery,
    globalFilterFn: (row, _columnId, filterValue) => {
      const needle = String(filterValue ?? '').trim().toLowerCase()
      if (!needle) return true
      const haystack = JSON.stringify(row.original).toLowerCase()
      return needle.split(/\s+/).every((token) => haystack.includes(token))
    },
    getRowId: (row, index) => getRowId(row, index),
    enableRowSelection: enableSelection,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  })

  useEffect(() => {
    if (lastQuery.current !== query) {
      lastQuery.current = query
      table.setPageIndex(0)
    }
  }, [query, table])

  const filteredRows = table.getFilteredRowModel().rows.map((row) => row.original)
  const selectedRows = table.getSelectedRowModel().rows.map((row) => row.original)
  const selectedCount = selectedRows.length
  const pageRows = table.getRowModel().rows
  const pageCount = Math.max(1, table.getPageCount())
  const pageIndex = Math.min(pagination.pageIndex, pageCount - 1)
  const total = filteredRows.length
  const from = total === 0 ? 0 : pageIndex * pagination.pageSize + 1
  const to = Math.min(total, (pageIndex + 1) * pagination.pageSize)

  const clearSelection = () => setRowSelection({})
  const hiderColumns = table.getAllLeafColumns().filter((column) => column.id !== 'select' && column.getCanHide())

  // A row opens with Enter as well as a click. Keys pressed on a checkbox or a menu inside the row are theirs.
  const onRowKeyDown = (event: KeyboardEvent<HTMLElement>, row: TData) => {
    if (!onRowClick || event.target !== event.currentTarget || event.key !== 'Enter') return
    event.preventDefault()
    onRowClick(row)
  }

  if (blank && !loading && data.length === 0) {
    return (
      <div className={cn('surface', className)}>
        <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} className="py-16" />
      </div>
    )
  }

  return (
    <div className={cn('surface overflow-hidden', className)}>
      {summary && <div className="border-b border-line-soft px-4 py-3.5 sm:px-5">{summary}</div>}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-3 py-3 sm:px-4">
        {!hideSearch && (
          <div className="relative w-full sm:w-auto sm:min-w-[14rem] sm:max-w-[20rem] sm:flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="field h-10 min-h-0 py-0 pl-9 pr-10 text-ui"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search"><X size={15} /></button>
            )}
          </div>
        )}
        {filters}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {toolbarActions}
          {onExport && (
            <Tooltip content={selectedCount ? `${exportLabel} the ${selectedCount} ticked` : exportLabel}>
              <IconButton label={selectedCount ? `${exportLabel}, ${selectedCount} selected` : exportLabel} title="" onClick={() => onExport(selectedCount ? selectedRows : filteredRows, selectedCount > 0)} disabled={total === 0} className="border border-line-control bg-surface">
                <Download size={17} />
              </IconButton>
            </Tooltip>
          )}
          <DropdownMenu>
            <Tooltip content="Columns and rows">
              <DropdownMenuTrigger asChild>
                <IconButton label="Columns and rows" title="" className="border border-line-control bg-surface"><SlidersHorizontal size={17} /></IconButton>
              </DropdownMenuTrigger>
            </Tooltip>
            <DropdownMenuContent align="end" className="max-h-[420px] w-[250px] overflow-y-auto">
              <DropdownMenuLabel>Columns</DropdownMenuLabel>
              {hiderColumns.map((column) => {
                const label = typeof column.columnDef.header === 'string' ? column.columnDef.header : (column.columnDef.meta as ColumnMeta | undefined)?.label ?? column.id
                return (
                  <DropdownMenuCheckboxItem key={column.id} checked={column.getIsVisible()} onCheckedChange={(value) => column.toggleVisibility(Boolean(value))} onSelect={(event) => event.preventDefault()}>
                    {label}
                  </DropdownMenuCheckboxItem>
                )
              })}
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={dense} onCheckedChange={(value) => setDense(Boolean(value))} onSelect={(event) => event.preventDefault()}>
                Compact rows
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Rows on a page</DropdownMenuLabel>
              <div className="flex gap-1 px-2 pb-1.5" role="group" aria-label="Rows on a page">
                {PAGE_SIZES.map((size) => (
                  <button key={size} type="button" aria-pressed={pagination.pageSize === size} onClick={() => { table.setPageSize(size); table.setPageIndex(0) }}
                    className={cn('tabular h-9 flex-1 rounded-md text-label font-semibold transition-colors', pagination.pageSize === size ? 'bg-ink text-canvas' : 'text-ink-2 hover:bg-surface-3 hover:text-ink')}>
                    {size}
                  </button>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* What to do with the ticked rows */}
      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line-soft bg-info-soft px-3 py-2.5 sm:px-4" role="region" aria-label="Selected rows">
          <span className="tabular mr-1 text-label font-semibold text-ink">{selectedCount} selected</span>
          {/* On a phone the actions take their own line under the count, with Clear beside the count. */}
          <div className="order-last flex w-full flex-wrap items-center gap-1.5 sm:order-none sm:w-auto">{bulkActions?.(selectedRows, clearSelection)}</div>
          <Button variant="ghost" size="sm" icon={<X size={14} />} onClick={clearSelection} className="ml-auto">Clear</Button>
        </div>
      )}

      {/* Body */}
      {loading ? (
        <div className="divide-y divide-line-soft" aria-busy="true" aria-label="Loading rows">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4 px-4 py-4">
              <Skeleton className="size-5 shrink-0" /><Skeleton className="h-3.5 w-24 shrink-0" /><Skeleton className="h-3.5 max-w-[260px] flex-1" /><Skeleton className="hidden h-3.5 w-24 sm:block" /><Skeleton className="ml-auto h-6 w-20" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {/* Desktop table: the header row stays in view while the rows scroll */}
          <div className="muted-scroll hidden max-h-[min(72vh,56rem)] overflow-auto md:block">
            <table className="w-full min-w-[680px] border-separate border-spacing-0 text-left">
              <thead>
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort()
                      const sorted = header.column.getIsSorted()
                      const align = (header.column.columnDef.meta as ColumnMeta | undefined)?.align
                      const isSelect = header.column.id === 'select'
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                          style={{ width: header.getSize() !== 150 ? header.getSize() : undefined }}
                          className={cn(
                            'sticky top-0 z-10 h-11 whitespace-nowrap border-b border-line bg-surface px-3 text-meta font-semibold text-ink-3 first:pl-4 last:pr-4',
                            align === 'right' && 'text-right', align === 'center' && 'text-center', isSelect && 'pr-1',
                          )}
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button type="button" onClick={header.column.getToggleSortingHandler()} className={cn('group inline-flex min-h-8 items-center gap-1 rounded-sm text-meta font-semibold transition-colors hover:text-ink', sorted ? 'text-ink' : 'text-ink-3', align === 'right' && 'flex-row-reverse')}>
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {sorted === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : sorted === 'desc' ? <ArrowDown size={13} aria-hidden="true" /> : <ArrowUpDown size={13} className="opacity-0 transition-opacity group-hover:opacity-70 group-focus-visible:opacity-70" aria-hidden="true" />}
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </th>
                      )
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {pageRows.map((row, rowIndex) => {
                  const selected = row.getIsSelected()
                  const last = rowIndex === pageRows.length - 1
                  return (
                    <tr
                      key={row.id}
                      onClick={() => onRowClick?.(row.original)}
                      onKeyDown={(event) => onRowKeyDown(event, row.original)}
                      tabIndex={onRowClick ? 0 : undefined}
                      data-selected={selected || undefined}
                      className={cn(
                        'group transition-colors focus-visible:outline-offset-[-2px] data-[selected]:bg-info-soft',
                        onRowClick && 'cursor-pointer hover:bg-surface-2 data-[selected]:hover:bg-info-soft',
                        rowClassName?.(row.original),
                      )}
                    >
                      {row.getVisibleCells().map((cell, cellIndex) => {
                        const meta = cell.column.columnDef.meta as ColumnMeta | undefined
                        return (
                          <td
                            key={cell.id}
                            className={cn(
                              'px-3 align-middle text-ui text-ink first:pl-4 last:pr-4',
                              !last && 'border-b border-line-soft',
                              meta?.align === 'right' && 'text-right', meta?.align === 'center' && 'text-center', meta?.className,
                              dense ? 'h-11 py-1.5' : 'h-14 py-2.5',
                              // A ticked row is marked along its left edge as well as tinted.
                              cellIndex === 0 && selected && 'shadow-[inset_3px_0_0_var(--action)]',
                              cell.column.id === 'select' && 'pr-1',
                            )}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Phone cards */}
          <ul className="divide-y divide-line-soft md:hidden">
            {pageRows.map((row) => {
              const cells = row.getVisibleCells().filter((cell) => cell.column.id !== 'select' && !(cell.column.columnDef.meta as ColumnMeta | undefined)?.mobileHidden)
              const byPlace = (place: ColumnMeta['mobile']) => cells.filter((cell) => (cell.column.columnDef.meta as ColumnMeta | undefined)?.mobile === place)
              const eyebrow = byPlace('eyebrow')
              const primary = byPlace('primary')
              const inline = byPlace('inline')
              const action = byPlace('action')
              const fields = cells.filter((cell) => !(cell.column.columnDef.meta as ColumnMeta | undefined)?.mobile)
              const selected = row.getIsSelected()
              return (
                <li
                  key={row.id}
                  data-row-card=""
                  data-selected={selected || undefined}
                  onClick={() => onRowClick?.(row.original)}
                  onKeyDown={(event) => onRowKeyDown(event, row.original)}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={cn('flex items-start gap-3 px-4 py-3.5 transition-colors focus-visible:outline-offset-[-2px] data-[selected]:bg-info-soft data-[selected]:shadow-[inset_3px_0_0_var(--action)]', onRowClick && 'cursor-pointer active:bg-surface-2')}
                >
                  {enableSelection && (
                    <span className="-m-2 grid size-9 shrink-0 place-items-center" onClick={(event) => event.stopPropagation()}>
                      <Checkbox checked={selected} onCheckedChange={(value) => row.toggleSelected(Boolean(value))} aria-label={`Select row ${row.index + 1}`} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    {(eyebrow.length > 0 || primary.length > 0) && (
                      <div className="min-w-0">
                        {eyebrow.map((cell) => <div key={cell.id} className="min-w-0 text-label">{flexRender(cell.column.columnDef.cell, cell.getContext())}</div>)}
                        {primary.map((cell) => <div key={cell.id} className="mt-0.5 min-w-0 break-words">{flexRender(cell.column.columnDef.cell, cell.getContext())}</div>)}
                      </div>
                    )}
                    {inline.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {inline.map((cell) => <span key={cell.id} className="inline-flex">{flexRender(cell.column.columnDef.cell, cell.getContext())}</span>)}
                      </div>
                    )}
                    {fields.length > 0 && (
                      <dl className={cn('grid grid-cols-2 gap-x-3 gap-y-2', (eyebrow.length > 0 || primary.length > 0 || inline.length > 0) && 'mt-2.5')}>
                        {fields.map((cell) => {
                          const meta = cell.column.columnDef.meta as ColumnMeta | undefined
                          const label = typeof cell.column.columnDef.header === 'string' ? cell.column.columnDef.header : meta?.label ?? cell.column.id
                          return (
                            <div key={cell.id} className="min-w-0">
                              <dt className="text-meta font-semibold text-ink-3">{label}</dt>
                              <dd className="mt-0.5 break-words text-ui text-ink">{flexRender(cell.column.columnDef.cell, cell.getContext())}</dd>
                            </div>
                          )
                        })}
                      </dl>
                    )}
                  </div>
                  {action.length > 0 && <div className="-mr-2 -mt-1.5 shrink-0">{action.map((cell) => <span key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</span>)}</div>}
                </li>
              )
            })}
          </ul>

          {pageRows.length === 0 && (
            query ? (
              <EmptyState icon={<SearchX size={22} strokeWidth={1.7} />} title={`Nothing matches “${query}”`} action={<Button size="sm" variant="secondary" onClick={() => setQuery('')}>Clear search</Button>} />
            ) : (
              <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
            )
          )}
        </>
      )}

      {/* Footer: where you are in the list, and paging. Left out when every row is on show. */}
      {!loading && pageCount > 1 && (
        <div className="flex items-center justify-between gap-4 border-t border-line-soft px-3 py-2 sm:px-4">
          <div className="text-label text-ink-2" aria-live="polite">
            <span className="tabular font-semibold text-ink">{from}–{to}</span> of <span className="tabular font-semibold text-ink">{total}</span>
          </div>
          <div className="flex items-center gap-1">
            <IconButton label="Previous page" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} className="size-9"><ChevronLeft size={17} /></IconButton>
            <span className="tabular min-w-[4rem] text-center text-label text-ink-2"><span className="font-semibold text-ink">{pageIndex + 1}</span> of {pageCount}</span>
            <IconButton label="Next page" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} className="size-9"><ChevronRight size={17} /></IconButton>
          </div>
        </div>
      )}
    </div>
  )
}
