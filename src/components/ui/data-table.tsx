import {
  flexRender, type ColumnVisibilityState, type RowData, type RowSelectionState, type SortingState,
} from '@tanstack/react-table'
import {
  getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useLegacyTable,
  type LegacyColumnDef,
} from '@tanstack/react-table/legacy'
import {
  ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Download, Search, SlidersHorizontal, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { Button, IconButton } from './primitives'
import { Checkbox } from './controls'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './menu'
import { EmptyState, TableSkeleton } from './states'

const PAGE_SIZES = [8, 15, 25, 50]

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
  enableSelection?: boolean
  compact?: boolean
  className?: string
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
  emptyAction, loading = false, initialSort, initialPageSize = 8, hideSearch = false, enableSelection = true, compact = false, className,
}: DataTableProps<TData>) {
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
      size: 36,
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

  return (
    <div className={cn('surface overflow-hidden', className)}>
      {/* Toolbar */}
      <div className="flex flex-col gap-2.5 border-b border-line-soft p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          {!hideSearch && (
            <div className="relative min-w-[180px] flex-1 sm:max-w-[320px]">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="field h-10 min-h-0 py-0 pl-9 pr-9 text-ui"
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:bg-surface-3 hover:text-ink" aria-label="Clear search"><X size={14} /></button>
              )}
            </div>
          )}
          {filters}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {toolbarActions}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" icon={<Columns3 size={16} />} className="px-2.5"><span className="hidden lg:inline">Columns</span></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-[360px] w-[240px] overflow-y-auto">
                <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
                {hiderColumns.map((column) => {
                  const label = typeof column.columnDef.header === 'string' ? column.columnDef.header : (column.columnDef.meta as { label?: string } | undefined)?.label ?? column.id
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
              </DropdownMenuContent>
            </DropdownMenu>
            {onExport && (
              <Button variant="secondary" size="sm" icon={<Download size={15} />} onClick={() => onExport(selectedCount ? selectedRows : filteredRows, selectedCount > 0)} disabled={total === 0}>
                <span className="hidden sm:inline">{exportLabel}</span>
              </Button>
            )}
          </div>
        </div>

        {selectedCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-info-soft px-3 py-2">
            <span className="text-label font-semibold text-ink">{selectedCount} selected</span>
            <div className="flex flex-wrap items-center gap-1.5">{bulkActions?.(selectedRows, clearSelection)}</div>
            <button type="button" onClick={clearSelection} className="ml-auto text-label font-semibold text-ink-2 underline-offset-2 hover:text-ink hover:underline">Clear</button>
          </div>
        )}
      </div>

      {/* Body */}
      {loading ? (
        <div className="p-3"><TableSkeleton rows={6} /></div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[680px] border-collapse text-left">
              <thead>
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id} className="border-b border-line-strong bg-surface-2">
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort()
                      const sorted = header.column.getIsSorted()
                      const align = (header.column.columnDef.meta as { align?: 'right' | 'center' } | undefined)?.align
                      const isSelect = header.column.id === 'select'
                      return (
                        <th key={header.id} scope="col" style={{ width: header.getSize() !== 150 ? header.getSize() : undefined }} className={cn('whitespace-nowrap px-3 py-2.5 text-meta font-semibold text-ink-2 first:pl-4 last:pr-4', align === 'right' && 'text-right', align === 'center' && 'text-center', isSelect && 'w-9 pr-0')}>
                          {header.isPlaceholder ? null : canSort ? (
                            <button type="button" onClick={header.column.getToggleSortingHandler()} className={cn('group inline-flex items-center gap-1 rounded-sm text-meta font-semibold transition-colors hover:text-ink', sorted ? 'text-ink' : 'text-ink-2', align === 'right' && 'flex-row-reverse')}>
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {sorted === 'asc' ? <ArrowUp size={13} /> : sorted === 'desc' ? <ArrowDown size={13} /> : <ArrowUpDown size={13} className="opacity-0 transition-opacity group-hover:opacity-70 group-focus-visible:opacity-70" />}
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
                {pageRows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => onRowClick?.(row.original)}
                    data-selected={row.getIsSelected() || undefined}
                    className={cn(
                      'group border-b border-line-soft transition-colors last:border-b-0 data-[selected]:bg-info-soft',
                      onRowClick && 'cursor-pointer hover:bg-surface-2',
                      rowClassName?.(row.original),
                    )}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const align = (cell.column.columnDef.meta as { align?: 'right' | 'center'; className?: string } | undefined)
                      return (
                        <td key={cell.id} className={cn('px-3 align-middle text-ui text-ink first:pl-4 last:pr-4', align?.align === 'right' && 'text-right', align?.align === 'center' && 'text-center', align?.className, dense ? 'py-1.5' : 'py-3')}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="divide-y divide-line-soft md:hidden">
            {pageRows.map((row) => (
              <div key={row.id} className={cn('p-3.5', onRowClick && 'cursor-pointer active:bg-surface-2')} onClick={() => onRowClick?.(row.original)}>
                <div className="flex items-start gap-2.5">
                  {enableSelection && (
                    <span className="pt-0.5" onClick={(event) => event.stopPropagation()}>
                      <Checkbox checked={row.getIsSelected()} onCheckedChange={(value) => row.toggleSelected(Boolean(value))} aria-label={`Select row ${row.index + 1}`} />
                    </span>
                  )}
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-3 gap-y-2">
                    {row.getVisibleCells().filter((cell) => cell.column.id !== 'select').map((cell) => {
                      const meta = cell.column.columnDef.meta as { label?: string; mobileHidden?: boolean } | undefined
                      if (meta?.mobileHidden) return null
                      const label = typeof cell.column.columnDef.header === 'string' ? cell.column.columnDef.header : meta?.label ?? cell.column.id
                      return (
                        <div key={cell.id} className="min-w-0">
                          <div className="mb-0.5 text-meta font-semibold text-ink-3">{label}</div>
                          <div className="break-words text-ui text-ink">{flexRender(cell.column.columnDef.cell, cell.getContext())}</div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {pageRows.length === 0 && (
            <div className="border-t border-line-soft">
              {query ? (
                <EmptyState icon={<SlidersHorizontal size={28} strokeWidth={1.6} />} title={`Nothing matches “${query}”`} description="Try another word, or clear the search and filters." action={<Button size="sm" variant="secondary" onClick={() => setQuery('')}>Clear search</Button>} />
              ) : (
                <EmptyState title={emptyTitle} description={emptyDescription ?? 'Add the first one, or change the filters above.'} action={emptyAction} />
              )}
            </div>
          )}
        </>
      )}

      {/* Footer */}
      {!loading && total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-4 py-2.5">
          <div className="text-label font-medium text-ink-2">
            <span className="tabular font-semibold text-ink">{from}–{to}</span> of <span className="tabular font-semibold text-ink">{total}</span>
            {table.getFilteredSelectedRowModel().rows.length > 0 && <span className="ml-2 text-ink-2">({selectedCount} selected)</span>}
          </div>
          <div className="flex items-center gap-1.5">
            <label className="mr-1 hidden items-center gap-2 text-label text-ink-2 sm:inline-flex">
              Rows per page
              <select value={pagination.pageSize} onChange={(event) => { table.setPageSize(Number(event.target.value)); table.setPageIndex(0) }} className="field h-9 min-h-0 w-[4.75rem] py-0 pl-2.5 pr-7 text-label" aria-label="Rows per page">
                {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <IconButton label="Previous page" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} className="size-9 border border-line-strong bg-surface"><ChevronLeft size={16} /></IconButton>
            <span className="tabular min-w-[84px] text-center text-label font-medium text-ink-2">Page {pageIndex + 1} of {pageCount}</span>
            <IconButton label="Next page" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} className="size-9 border border-line-strong bg-surface"><ChevronRight size={16} /></IconButton>
          </div>
        </div>
      )}
    </div>
  )
}
