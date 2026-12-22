import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2, Download, Eye, FileSpreadsheet, ListChecks, RotateCcw, Trash2, Upload,
} from 'lucide-react'
import { useId, useMemo, useRef, useState, type DragEvent } from 'react'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Checkbox } from '../components/ui/controls'
import { Badge, Button, IconButton, PageHeader } from '../components/ui/primitives'
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { getPermitChecklists, resetPermitChecklist, savePermitChecklist } from '../lib/permit-api'
import { MAX_UPLOAD_ITEMS, previewMerge, readChecklistFile, sampleChecklistCsv, sampleChecklistRows, type ImportedChecklist } from '../lib/permit-checklist-import'
import { sectionHeadings } from '../lib/permit-format'
import type { ChecklistItemInput, PermitChecklistTemplate } from '../lib/permit-types'
import { cn, downloadFile, formatDateTime } from '../lib/utils'
import { buildXlsx, downloadBlob } from '../lib/xlsx-writer'

function downloadSample(template?: PermitChecklistTemplate) {
  const type = template?.title ?? 'Work permit'
  const rows = sampleChecklistRows(type, template?.items ?? [])
  const base = `${(template?.type ?? 'permit').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-checklist-sample`
  downloadBlob(`${base}.xlsx`, buildXlsx(rows, { sheetName: 'Checklist', widths: [26, 80, 16] }))
}

function ItemsDialog({ template, onClose }: { template: PermitChecklistTemplate; onClose: () => void }) {
  const headings = sectionHeadings(template.items)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent variant="xl">
        <DialogHeader>
          <span className="eyebrow">{template.sourceForm ? `Form ${template.sourceForm}` : 'Permit checklist'}</span>
          <DialogTitle>{template.title} checklist</DialogTitle>
          <DialogDescription>{template.items.length} items, {template.mandatoryCount} must be “Yes” before approval. New permits of this type use this list.</DialogDescription>
        </DialogHeader>
        <DialogBody className="p-0 sm:p-0">
          <ol className="divide-y divide-line-soft">
            {template.items.map((item, index) => {
              const header = headings[index]
              return (
                <li key={`${item.text}-${index}`}>
                  {header && <div className="bg-surface-2/70 px-5 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-info sm:px-6">{header}</div>}
                  <div className="flex gap-3 px-5 py-2.5 sm:px-6">
                    <span className="w-6 shrink-0 text-right font-mono text-[11px] text-ink-3">{index + 1}</span>
                    <span className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-ink">{item.text}</span>
                    {item.mandatory && <span className="h-fit shrink-0 rounded bg-critical-soft px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide text-critical">Must</span>}
                  </div>
                </li>
              )
            })}
          </ol>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" icon={<Download size={14} />} onClick={() => downloadSample(template)}>Download as Excel</Button>
          <Button variant="primary" onClick={onClose}>Close</Button>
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
        ? `${result.added} new item${result.added === 1 ? '' : 's'} added, ${result.skipped} already in the list. ${result.total} items in total.`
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

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent variant="xl">
        <DialogHeader>
          <span className="eyebrow">{template.title}</span>
          <DialogTitle>Upload a company checklist</DialogTitle>
          <DialogDescription>One requirement per row. Columns: Item, Section (optional) and Mandatory (Y/N). Excel (.xlsx) or CSV.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <label
            htmlFor={inputId}
            onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold-bright',
              dragging ? 'border-gold bg-gold-soft' : 'border-line bg-surface-2/50 hover:bg-surface-2',
            )}
          >
            <FileSpreadsheet size={28} className="text-success" aria-hidden="true" />
            <span className="text-[13px] font-semibold text-ink">{fileName ? `Chosen: ${fileName}` : 'Choose an Excel or CSV file'}</span>
            <span className="text-[11.5px] text-ink-3">or drop it here · up to {MAX_UPLOAD_ITEMS} items · 5 MB</span>
            <input ref={inputRef} id={inputId} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(event) => void read(event.target.files?.[0])} />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
            Not sure about the layout?
            <Button size="xs" variant="ghost" icon={<Download size={13} />} onClick={() => downloadSample(template)}>Download the sample Excel file</Button>
            <Button size="xs" variant="ghost" icon={<Download size={13} />} onClick={() => downloadFile(`${template.type.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-checklist-sample.csv`, sampleChecklistCsv(template.title, template.items), 'text/csv;charset=utf-8')}>or as CSV</Button>
          </div>

          {reading && <div className="space-y-2" aria-busy="true" aria-label="Reading the file"><Skeleton className="h-8" /><Skeleton className="h-40" /></div>}
          {error && (
            <InlineAlert tone="critical" title={error.message}>
              {error.details.length ? <ul className="list-disc space-y-0.5 pl-4">{error.details.map((item) => <li key={item}>{item}</li>)}</ul> : 'Nothing was saved.'}
            </InlineAlert>
          )}

          {parsed && items.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="success">{items.length} items found</Badge>
                <Badge tone="neutral">{items.filter((item) => item.mandatory).length} mandatory</Badge>
                {parsed.duplicates > 0 && <Badge tone="warning">{parsed.duplicates} repeated rows joined</Badge>}
                {parsed.emptyRows > 0 && <Badge tone="neutral">{parsed.emptyRows} empty rows skipped</Badge>}
                <span className="text-[11px] text-ink-3">
                  Read from columns: item “{parsed.columns.item}”{parsed.columns.section ? `, section “${parsed.columns.section}”` : ''}{parsed.columns.mandatory ? `, mandatory “${parsed.columns.mandatory}”` : ''}
                </span>
              </div>
              {parsed.issues.length > 0 && (
                <InlineAlert tone="warning" title="Please check">
                  <ul className="list-disc space-y-0.5 pl-4">{parsed.issues.map((item) => <li key={item}>{item}</li>)}</ul>
                </InlineAlert>
              )}

              <div className="max-h-[340px] overflow-auto rounded-xl border border-line">
                <table className="w-full text-left text-[12px]">
                  <caption className="sr-only">Items found in the file. Untick Must or remove rows before saving.</caption>
                  <thead className="sticky top-0 z-10 bg-surface-2 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink-3">
                    <tr><th className="w-10 px-3 py-2">No.</th><th className="px-3 py-2">Section</th><th className="px-3 py-2">Requirement</th><th className="w-16 px-3 py-2 text-center">Must</th><th className="w-12 px-2 py-2"><span className="sr-only">Remove</span></th></tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft">
                    {items.map((item, index) => (
                      <tr key={`${item.text}-${index}`} className="align-top">
                        <td className="px-3 py-2 font-mono text-[11px] text-ink-3">{index + 1}</td>
                        <td className="px-3 py-2 text-ink-2">{item.section || '—'}</td>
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

              <fieldset className="grid gap-2.5 sm:grid-cols-2">
                <legend className="label mb-2">How should it be saved?</legend>
                {([
                  { value: 'merge', title: 'Add to the current checklist', text: `${merge.added} new item${merge.added === 1 ? '' : 's'} will be added. ${merge.skipped} already in the list will be skipped. ${merge.total} items in total.` },
                  { value: 'replace', title: 'Replace the current checklist', text: `Only the ${items.length} items from this file will be used. The ${template.items.length} current items are removed.` },
                ] as const).map((option) => (
                  <label key={option.value} className={cn('flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold-bright', mode === option.value ? 'border-gold-bright/60 bg-gold-soft' : 'border-line hover:bg-surface-2')}>
                    <input type="radio" name="checklist-mode" value={option.value} checked={mode === option.value} onChange={() => setMode(option.value)} className="mt-0.5 accent-[var(--color-gold,#c9a227)]" />
                    <span>
                      <span className="block text-[12.5px] font-bold text-ink">{option.title}</span>
                      <span className="mt-0.5 block text-[11.5px] leading-relaxed text-ink-2">{option.text}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {mode === 'replace' && <InlineAlert tone="warning" title="The built-in items will not be used">Make sure your file covers every legal and company requirement for {template.title.toLowerCase()}.</InlineAlert>}
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" icon={<Upload size={14} />} loading={saving} disabled={!items.length || reading || (mode === 'merge' && merge.added === 0)} onClick={() => void save()}>
            {mode === 'merge' ? (merge.added ? `Add ${merge.added} item${merge.added === 1 ? '' : 's'}` : 'Nothing new to add') : `Replace with ${items.length} items`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PermitChecklistsPage() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const query = useQuery({ queryKey: ['permit-checklists'], queryFn: ({ signal }) => getPermitChecklists(signal) })
  const [viewing, setViewing] = useState<PermitChecklistTemplate | null>(null)
  const [uploading, setUploading] = useState<PermitChecklistTemplate | null>(null)
  const [resetting, setResetting] = useState<PermitChecklistTemplate | null>(null)
  const [busy, setBusy] = useState(false)
  const templates = query.data?.templates ?? []
  const canManage = Boolean(query.data?.canManage)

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
      toast.error('Could not reset the checklist', (caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Safety Management · Permit to Work"
        title="Permit Checklists"
        description="Each permit type has a compliance checklist. Upload your company’s own list from Excel. New permits use the saved list."
        actions={<Button variant="secondary" icon={<Download size={15} />} onClick={() => downloadSample()}>Download sample Excel</Button>}
      />

      {query.data && !canManage && (
        <InlineAlert tone="info" title="You can view the checklists">Only admins and safety managers can upload or change them.</InlineAlert>
      )}

      <section className="surface rounded-2xl p-4 sm:p-5" aria-labelledby="checklist-how">
        <h2 id="checklist-how" className="font-display text-[14.5px] font-semibold text-ink">How to use your own checklist</h2>
        <ol className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {[
            ['Download the sample', 'Open it in Excel. Keep the three columns: Section, Item, Mandatory (Y/N).'],
            ['Write one requirement per row', 'Put Y in Mandatory for items that must be “Yes” before a permit is approved.'],
            ['Upload and check', 'Check the preview, then add the items to the current list or replace it.'],
          ].map(([title, text], index) => (
            <li key={title} className="flex gap-3 rounded-xl border border-line bg-surface-2/40 p-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-gold text-[11px] font-bold text-white" aria-hidden="true">{index + 1}</span>
              <span><span className="block text-[12.5px] font-bold text-ink">{title}</span><span className="mt-0.5 block text-[11.5px] leading-relaxed text-ink-2">{text}</span></span>
            </li>
          ))}
        </ol>
      </section>

      {query.isLoading && <div className="grid gap-3 md:grid-cols-2">{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-40 rounded-2xl" />)}</div>}
      {query.isError && <ErrorState message={(query.error as Error).message} onRetry={() => void query.refetch()} />}
      {query.data && !templates.length && <EmptyState icon={<ListChecks size={22} />} title="No permit types" description="Permit types appear here once they are set up." />}

      <div className="grid gap-3 md:grid-cols-2">
        {templates.map((template) => (
          <article key={template.type} className="surface flex flex-col rounded-2xl p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-[15px] font-semibold text-ink">{template.title}</h2>
                <p className="mt-0.5 text-[11.5px] text-ink-3">{template.sourceForm ? `Company form ${template.sourceForm}` : 'SENTRAVA standard checklist'}</p>
              </div>
              {template.company
                ? <Badge tone="gold" icon={<Building2 size={11} />}>Company list</Badge>
                : <Badge tone="neutral">Built-in</Badge>}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge tone="info">{template.items.length} items</Badge>
              <Badge tone="critical">{template.mandatoryCount} must be Yes</Badge>
            </div>
            <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink-2">
              {template.company
                ? `${template.company.mode === 'merge' ? `Built-in list plus items from ${template.company.sourceName || 'an uploaded file'}` : `Replaced by ${template.company.sourceName || 'an uploaded file'}`}. Saved by ${template.company.updatedByName || 'an admin'} on ${formatDateTime(template.company.updatedAt)}.`
                : template.sourceForm ? `${template.builtInCount} items from the company permit form.` : `${template.builtInCount} items from the SENTRAVA standard list.`}
            </p>
            <div className="mt-auto flex flex-wrap gap-1.5 pt-3.5">
              <Button size="sm" variant="secondary" icon={<Eye size={14} />} onClick={() => setViewing(template)}>View items</Button>
              {canManage && <Button size="sm" variant="primary" icon={<Upload size={14} />} onClick={() => setUploading(template)}>Upload Excel</Button>}
              {canManage && template.company && <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={() => setResetting(template)}>Use built-in list</Button>}
            </div>
          </article>
        ))}
      </div>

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
            <DialogTitle>Use the built-in checklist?</DialogTitle>
            <DialogDescription>{resetting ? `Your uploaded items for ${resetting.title.toLowerCase()} are removed. New permits use the ${resetting.builtInCount} built-in items. Permits already raised keep their checklist.` : ''}</DialogDescription>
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
