import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, RotateCcw, Trash2, Upload } from 'lucide-react'
import { useId, useMemo, useRef, useState, type DragEvent } from 'react'
import { ChartLegend, chartMuted, chartSeries } from '../components/ui/chart-kit'
import { Checkbox } from '../components/ui/controls'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { DropdownMenuItem, MoreMenu } from '../components/ui/menu'
import { Badge, Button, IconButton, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { getPermitChecklists, resetPermitChecklist, savePermitChecklist } from '../lib/permit-api'
import { MAX_UPLOAD_ITEMS, previewMerge, readChecklistFile, sampleChecklistCsv, sampleChecklistRows, type ImportedChecklist } from '../lib/permit-checklist-import'
import { sectionHeadings } from '../lib/permit-format'
import type { ChecklistItemInput, PermitChecklistTemplate } from '../lib/permit-types'
import { cn, downloadFile, formatDate } from '../lib/utils'
import { buildXlsx, downloadBlob } from '../lib/xlsx-writer'

const fileBase = (template?: PermitChecklistTemplate) => `${(template?.type ?? 'permit').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-checklist-sample`
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** The Excel file to fill in. With a permit type it already holds that type's current items. */
function downloadSample(template?: PermitChecklistTemplate) {
  const rows = sampleChecklistRows(template?.title ?? 'Work permit', template?.items ?? [])
  downloadBlob(`${fileBase(template)}.xlsx`, buildXlsx(rows, { sheetName: 'Checklist', widths: [26, 80, 16] }))
}

function ItemsDialog({ template, onClose }: { template: PermitChecklistTemplate; onClose: () => void }) {
  const headings = sectionHeadings(template.items)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent variant="xl">
        <DialogHeader>
          <DialogTitle>{template.title} checklist</DialogTitle>
          <DialogDescription>
            {template.mandatoryCount > 0
              ? `${plural(template.items.length, 'item')}. The ${template.mandatoryCount} marked Must have to be “Yes” before approval.`
              : `${plural(template.items.length, 'item')}.`}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="p-0 sm:p-0">
          <ol className="divide-y divide-line-soft">
            {template.items.map((item, index) => {
              const header = headings[index]
              return (
                <li key={`${item.text}-${index}`}>
                  {header && <div className="bg-surface-2 px-5 py-2 text-meta font-semibold text-ink-2 sm:px-6">{header}</div>}
                  <div className="flex gap-3 px-5 py-2.5 sm:px-6">
                    <span className="tabular w-6 shrink-0 text-right text-label text-ink-3">{index + 1}</span>
                    <span className="min-w-0 flex-1 text-ui leading-relaxed text-ink">{item.text}</span>
                    {item.mandatory && <Badge tone="critical" className="h-fit shrink-0">Must</Badge>}
                  </div>
                </li>
              )
            })}
          </ol>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" icon={<Download size={14} />} onClick={() => downloadSample(template)}>Download as Excel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function UploadDialog({ template, onClose, onSaved }: { template: PermitChecklistTemplate; onClose: () => void; onSaved: (template: PermitChecklistTemplate, message: string) => void }) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [fileName, setFileName] = useState('')
  const [parsed, setParsed] = useState<ImportedChecklist | null>(null)
  const [items, setItems] = useState<ChecklistItemInput[]>([])
  const [mode, setMode] = useState<'merge' | 'replace'>('merge')
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null)
  const [dragging, setDragging] = useState(false)
  const merge = useMemo(() => previewMerge(template.items, items), [template.items, items])
  const mustCount = items.filter((item) => item.mandatory).length

  const read = async (file: File | undefined) => {
    if (!file) return
    setReading(true)
    setError(null)
    setParsed(null)
    setFileName(file.name)
    try {
      const result = await readChecklistFile(file)
      setParsed(result)
      setItems(result.items)
      if (!result.items.length) setError({ message: 'No checklist items were found in this file.', details: result.issues })
    } catch (caught) {
      setError({ message: (caught as Error).message || 'The file could not be read.', details: [] })
    } finally {
      setReading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    setDragging(false)
    void read(event.dataTransfer.files?.[0])
  }

  const save = async () => {
    if (!items.length) return
    setSaving(true)
    setError(null)
    try {
      const result = await savePermitChecklist(template.type, { mode, items, sourceName: fileName })
      const message = mode === 'merge'
        ? `${plural(result.added, 'new item')} added, ${result.skipped} already in the list. ${result.total} items in total.`
        : `The checklist now has ${result.total} items from ${fileName}.`
      onSaved(result.template, message)
    } catch (caught) {
      const failure = caught as Error & { details?: string[] }
      const details = failure.details ?? []
      setError({ message: details.length ? failure.message.replace(details.join(' '), '').trim() : failure.message, details })
    } finally {
      setSaving(false)
    }
  }

  const modes = [
    { value: 'merge', title: 'Add to the current list', text: `${merge.added} new, ${merge.skipped} already in the list. ${merge.total} items in total.` },
    { value: 'replace', title: 'Replace the current list', text: `Only these ${plural(items.length, 'item')} are used. The ${template.items.length} current items are removed.` },
  ] as const

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="xl">
        <DialogHeader>
          <DialogTitle>Upload Excel for {template.title}</DialogTitle>
          <DialogDescription>One requirement per row. Columns: Item, Section (optional) and Mandatory (Y/N). Excel (.xlsx) or CSV.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div>
            <label
              htmlFor={inputId}
              onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                'flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus',
                dragging ? 'border-action bg-info-soft' : 'border-line-strong bg-surface-2 hover:bg-surface-3',
              )}
            >
              <span className="max-w-full truncate text-body font-semibold text-ink">{fileName || 'Choose an Excel or CSV file'}</span>
              <span className="text-label text-ink-2">{fileName ? 'Choose or drop another file.' : `Or drop it here. Up to ${MAX_UPLOAD_ITEMS} items, 5 MB.`}</span>
              <input ref={inputRef} id={inputId} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(event) => void read(event.target.files?.[0])} />
            </label>
            <div className="mt-1 flex flex-wrap items-center gap-x-1 text-label text-ink-2">
              The current list:
              <Button variant="ghost" icon={<Download size={14} />} onClick={() => downloadSample(template)}>Download as Excel</Button>
              <Button variant="ghost" onClick={() => downloadFile(`${fileBase(template)}.csv`, sampleChecklistCsv(template.title, template.items), 'text/csv;charset=utf-8')}>Download as CSV</Button>
            </div>
          </div>

          {reading && <div className="space-y-2" aria-busy="true" aria-label="Reading the file"><Skeleton className="h-8" /><Skeleton className="h-40" /></div>}
          {error && (
            <InlineAlert tone="critical">
              {error.message}
              {error.details.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4">{error.details.map((item) => <li key={item}>{item}</li>)}</ul>}
            </InlineAlert>
          )}

          {parsed && items.length > 0 && (
            <>
              <p className="text-ui text-ink-2">
                <span className="font-semibold text-ink">{plural(items.length, 'item')} found</span>, {mustCount} must be “Yes”.
                {parsed.duplicates > 0 ? ` ${plural(parsed.duplicates, 'repeated row')} joined.` : ''}
                {parsed.emptyRows > 0 ? ` ${plural(parsed.emptyRows, 'empty row')} skipped.` : ''}
              </p>
              {parsed.issues.length > 0 && (
                <InlineAlert tone="warning" title="Check these">
                  <ul className="list-disc space-y-0.5 pl-4">{parsed.issues.map((item) => <li key={item}>{item}</li>)}</ul>
                </InlineAlert>
              )}

              <div className="max-h-[340px] overflow-auto rounded-lg border border-line">
                <table className="w-full text-left text-ui">
                  <caption className="sr-only">Items found in the file. Untick Must or remove rows before saving.</caption>
                  <thead className="sticky top-0 z-10 bg-surface-2 text-meta font-semibold text-ink-2">
                    <tr><th className="w-10 px-3 py-2">No.</th><th className="px-3 py-2">Section</th><th className="px-3 py-2">Requirement</th><th className="w-16 px-3 py-2 text-center">Must</th><th className="w-12 px-2 py-2"><span className="sr-only">Remove</span></th></tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft">
                    {items.map((item, index) => (
                      <tr key={`${item.text}-${index}`} className="align-top">
                        <td className="tabular px-3 py-2 text-label text-ink-3">{index + 1}</td>
                        <td className="px-3 py-2 text-ink-2">{item.section}</td>
                        <td className="px-3 py-2 text-ink">{item.text}</td>
                        <td className="px-3 py-2 text-center">
                          <Checkbox checked={item.mandatory} aria-label={`Item ${index + 1} must be Yes`} onCheckedChange={(checked) => setItems(items.map((entry, position) => (position === index ? { ...entry, mandatory: checked === true } : entry)))} />
                        </td>
                        <td className="px-2 py-1.5"><IconButton label={`Remove item ${index + 1}`} onClick={() => setItems(items.filter((_, position) => position !== index))}><Trash2 size={14} /></IconButton></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <fieldset>
                <legend className="label">How to save</legend>
                {modes.map((option) => (
                  <label key={option.value} className="flex min-h-10 cursor-pointer items-start gap-3 py-1.5">
                    <input type="radio" name={`${inputId}-mode`} value={option.value} checked={mode === option.value} onChange={() => setMode(option.value)} className="mt-1 size-4 shrink-0 accent-action" />
                    <span className="min-w-0">
                      <span className="block text-ui font-semibold text-ink">{option.title}</span>
                      <span className="block text-label leading-snug text-ink-2">{option.text}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {mode === 'replace' && <InlineAlert tone="warning">The built-in items will not be used. Make sure your file covers every legal and company requirement.</InlineAlert>}
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" loading={saving} disabled={!items.length || reading || (mode === 'merge' && merge.added === 0)} onClick={() => void save()}>
            {mode === 'replace' ? 'Replace the list' : merge.added || !items.length ? `Add ${plural(merge.added, 'item')}` : 'Nothing to add'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** One permit type's checklist as a bar on a shared scale: items that must be "Yes", then the other checks. */
function ChecklistBar({ template, max }: { template: PermitChecklistTemplate; max: number }) {
  const total = template.items.length
  const must = template.mandatoryCount
  const other = Math.max(0, total - must)
  return (
    <div className="flex h-2.5 w-full items-stretch" aria-hidden="true">
      <div className="flex h-full overflow-hidden rounded-xs" style={{ width: `${Math.max(2, (total / max) * 100)}%` }}>
        {must > 0 && <span className="h-full" style={{ width: `${(must / Math.max(1, total)) * 100}%`, background: chartSeries[0] }} />}
        {other > 0 && <span className="h-full border-l-2 border-surface" style={{ width: `${(other / Math.max(1, total)) * 100}%`, background: chartMuted }} />}
      </div>
    </div>
  )
}

/** Where the list comes from: the company form it follows, or the file it was uploaded from. */
function sourceLine(template: PermitChecklistTemplate): string {
  const form = template.sourceForm ? `Form ${template.sourceForm}` : 'Standard checklist'
  if (!template.company) return form
  const from = template.company.sourceName || 'an uploaded file'
  return template.company.mode === 'merge' ? `${form}, with items from ${from}` : `Items from ${from}`
}

export function PermitChecklistsPage() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const query = useQuery({ queryKey: ['permit-checklists'], queryFn: ({ signal }) => getPermitChecklists(signal) })
  const [viewing, setViewing] = useState<PermitChecklistTemplate | null>(null)
  const [uploading, setUploading] = useState<PermitChecklistTemplate | null>(null)
  const [resetting, setResetting] = useState<PermitChecklistTemplate | null>(null)
  const [busy, setBusy] = useState(false)
  const templates = useMemo(() => query.data?.templates ?? [], [query.data])
  const canManage = Boolean(query.data?.canManage)
  const longest = useMemo(() => Math.max(1, ...templates.map((template) => template.items.length)), [templates])
  // The same columns for the legend row and every list row, so the legend sits above the bars.
  const columns = canManage
    ? 'grid-cols-[minmax(0,1fr)_2.5rem] @3xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_2.5rem]'
    : 'grid-cols-1 @3xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]'

  const replaceTemplate = (template: PermitChecklistTemplate) => {
    queryClient.setQueryData(['permit-checklists'], (current: typeof query.data) => current ? { ...current, templates: current.templates.map((entry) => (entry.type === template.type ? template : entry)) } : current)
  }

  const reset = async () => {
    if (!resetting) return
    setBusy(true)
    try {
      const result = await resetPermitChecklist(resetting.type)
      replaceTemplate(result.template)
      toast.success(`${resetting.title} checklist reset`, 'New permits use the built-in list again.')
      setResetting(null)
    } catch (caught) {
      toast.error('The checklist was not reset', (caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Permit checklists"
        actions={canManage ? <Button variant="secondary" icon={<Download size={15} />} onClick={() => downloadSample()}>Download sample Excel</Button> : undefined}
      />

      {query.isError && <ErrorState message={(query.error as Error).message} onRetry={() => void query.refetch()} />}

      {query.isPending && (
        <div className="surface divide-y divide-line-soft" aria-busy="true" aria-label="Loading the checklists">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="flex items-center gap-6 px-4 py-4 sm:px-5">
              <div className="w-56 space-y-2"><Skeleton className="h-4 w-44" /><Skeleton className="h-3 w-32" /></div>
              <Skeleton className="hidden h-2.5 flex-1 sm:block" />
            </div>
          ))}
        </div>
      )}

      {query.data && !templates.length && <div className="surface"><EmptyState title="No permit types yet" /></div>}

      {templates.length > 0 && (
        <section className="@container surface overflow-hidden" aria-label="Checklists by permit type">
          <div className={cn('grid gap-x-6 border-b border-line-soft px-4 py-1.5 sm:px-5', columns)}>
            <div className="-mx-2 @3xl:col-start-2">
              <ChartLegend items={[{ label: 'Must be “Yes”', color: chartSeries[0], shape: 'bar' }, { label: 'Other checks', color: chartMuted, shape: 'bar' }]} />
            </div>
          </div>

          <ul className="divide-y divide-line-soft">
            {templates.map((template) => (
              <li key={template.type} className={cn('relative grid items-center gap-x-6 gap-y-2 px-4 py-3.5 transition-colors hover:bg-surface-2 sm:px-5', columns)}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="text-ui font-semibold leading-snug text-ink">
                      {/* The button's pressable area is stretched over the whole row; the row menu sits above it. */}
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        className="text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
                        onClick={() => setViewing(template)}
                      >
                        {template.title}
                      </button>
                    </h3>
                    {template.company && <Badge tone="info">Company list</Badge>}
                  </div>
                  <p className="mt-0.5 break-words text-label leading-snug text-ink-2">{sourceLine(template)}</p>
                  {template.company && (
                    <p className="mt-0.5 text-meta text-ink-3">Saved {formatDate(template.company.updatedAt)}{template.company.updatedByName ? ` by ${template.company.updatedByName}` : ''}</p>
                  )}
                </div>
                <div className="col-span-full row-start-2 min-w-0 @3xl:col-span-1 @3xl:col-start-2 @3xl:row-start-1">
                  <ChecklistBar template={template} max={longest} />
                  <p className="mt-1.5 text-label text-ink-2">
                    <span className="tabular font-semibold text-ink">{template.items.length}</span> items, <span className="tabular font-semibold text-ink">{template.mandatoryCount}</span> must be “Yes”
                  </p>
                </div>
                {canManage && (
                  <div className="relative z-10 col-start-2 row-start-1 @3xl:col-start-3">
                    <MoreMenu label={`More for ${template.title}`}>
                      <DropdownMenuItem onSelect={() => setUploading(template)}><Upload size={15} />Upload Excel</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => downloadSample(template)}><Download size={15} />Download as Excel</DropdownMenuItem>
                      {template.company && <DropdownMenuItem onSelect={() => setResetting(template)}><RotateCcw size={15} />Use built-in list</DropdownMenuItem>}
                    </MoreMenu>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {viewing && <ItemsDialog template={viewing} onClose={() => setViewing(null)} />}
      {uploading && (
        <UploadDialog
          template={uploading}
          onClose={() => setUploading(null)}
          onSaved={(template, message) => {
            replaceTemplate(template)
            toast.success(`${template.title} checklist saved`, `${message} New permits will use it.`)
            setUploading(null)
          }}
        />
      )}
      <Dialog open={Boolean(resetting)} onOpenChange={(open) => { if (!open && !busy) setResetting(null) }}>
        <DialogContent variant="center">
          <DialogHeader>
            <DialogTitle>Use the built-in list?</DialogTitle>
            <DialogDescription>{resetting ? `The uploaded items for ${resetting.title} are removed. New permits use the ${resetting.builtInCount} built-in items. Permits already raised keep their checklist.` : ''}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setResetting(null)} disabled={busy}>Keep my list</Button>
            <Button variant="danger" loading={busy} onClick={() => void reset()}>Use built-in list</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
