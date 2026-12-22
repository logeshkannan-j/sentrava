import { Check, CircleAlert, Lock, Plus, Sparkles, Trash2, Wind } from 'lucide-react'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { lockedMessage, type PermitDraft } from '../../lib/permit-draft'
import { formatSiteTime, gasLimitText, gasReadingResult, isoToSiteInput, newId, sectionHeadings, siteInputToIso, browserTimeZone } from '../../lib/permit-format'
import type {
  GasKey, PermitChecklistItem, PermitData, PermitEditScope, PermitGasTest, PermitIsolation, PermitPayload, PermitRecordInput, PermitAnswer,
} from '../../lib/permit-types'
import { cn } from '../../lib/utils'
import { Checkbox, Switch } from '../ui/controls'
import { Badge, Button, IconButton, ProgressBar } from '../ui/primitives'
import { InlineAlert } from '../ui/states'
import { SegmentedControl } from '../ui/tabs'

function Section({ title, description, children, locked, icon }: { title: string; description?: string; children: ReactNode; locked?: boolean; icon?: ReactNode }) {
  return (
    <section className="surface rounded-2xl p-4 sm:p-5">
      <div className="mb-3.5 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-display text-[14.5px] font-semibold text-ink">{icon}{title}</h3>
          {description ? <p className="mt-0.5 text-[12px] leading-relaxed text-ink-3">{description}</p> : null}
        </div>
        {locked ? <Badge tone="neutral" icon={<Lock size={11} />}>Locked</Badge> : null}
      </div>
      {children}
    </section>
  )
}

function TextField({ label, value, onChange, disabled, required, placeholder, multiline, maxLength = 300, hint, type = 'text' }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean; required?: boolean; placeholder?: string; multiline?: boolean; maxLength?: number; hint?: string; type?: string
}) {
  const id = useId()
  return (
    <div className="min-w-0">
      <label className="label" htmlFor={id}>{label}{required ? <span className="text-critical" aria-hidden="true"> *</span> : null}</label>
      {multiline ? (
        <textarea id={id} className="field min-h-[78px]" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} placeholder={placeholder} maxLength={maxLength} aria-required={required} />
      ) : (
        <input id={id} type={type} className="field" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} placeholder={placeholder} maxLength={maxLength} aria-required={required} />
      )}
      {hint ? <p className="mt-1 text-[11px] text-ink-3">{hint}</p> : null}
    </div>
  )
}

function SelectField({ label, value, onChange, options, disabled, required, placeholder = 'Choose…' }: {
  label: string; value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }>; disabled?: boolean; required?: boolean; placeholder?: string
}) {
  const id = useId()
  return (
    <div className="min-w-0">
      <label className="label" htmlFor={id}>{label}{required ? <span className="text-critical" aria-hidden="true"> *</span> : null}</label>
      <select id={id} className="field" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} aria-required={required}>
        <option value="">{placeholder}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  )
}

function ToggleChips({ label, options, selected, onChange, disabled, suggested = [] }: {
  label: string; options: string[]; selected: string[]; onChange: (next: string[]) => void; disabled?: boolean; suggested?: string[]
}) {
  const chosen = new Set(selected)
  const all = [...options, ...selected.filter((item) => !options.includes(item))]
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {all.map((option) => {
        const on = chosen.has(option)
        return (
          <button
            key={option}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(on ? selected.filter((item) => item !== option) : [...selected, option])}
            className={cn(
              'inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-60',
              on ? 'border-gold-bright/60 bg-gold-soft text-ink' : 'border-line bg-surface text-ink-2 hover:bg-surface-3',
            )}
          >
            <span className={cn('grid size-4 place-items-center rounded border', on ? 'border-gold bg-gold text-white' : 'border-line bg-surface-2')} aria-hidden="true">
              {on ? <Check size={11} strokeWidth={3} /> : null}
            </span>
            {option}
            {!on && suggested.includes(option) ? <span className="text-[9.5px] font-bold uppercase tracking-wide text-gold">Usual</span> : null}
          </button>
        )
      })}
    </div>
  )
}

const hoursBetween = (from: string, to: string) => {
  const start = Date.parse(from)
  const end = Date.parse(to)
  return Number.isFinite(start) && Number.isFinite(end) ? (end - start) / 3600000 : null
}

export function PermitDetailsForm({ permit, draft, onChange, scope }: {
  permit: PermitPayload
  draft: PermitDraft
  onChange: (draft: PermitDraft) => void
  scope: PermitEditScope
}) {
  const { catalog, type } = permit
  const timeZone = permit.org.timeZone
  const full = scope === 'full'
  const safety = scope === 'full' || scope === 'checklist'
  const gasOnly = scope === 'gas'
  const savedGasIds = useMemo(() => new Set(permit.document.data.gasTests.map((reading) => reading.id)), [permit.document.data.gasTests])
  const { record, data } = draft
  const setRecord = (patch: Partial<PermitRecordInput>) => onChange({ ...draft, record: { ...record, ...patch } })
  const setData = (patch: Partial<PermitData>) => onChange({ ...draft, data: { ...data, ...patch } })
  const typeChanged = record.permitType !== permit.document.permitType
  const duration = hoursBetween(data.validFromAt, data.validToAt)
  const zoneDiffers = browserTimeZone() && browserTimeZone() !== timeZone
  const missingSuggestedHazards = type.suggestedHazards.filter((item) => !data.hazards.includes(item))
  const missingSuggestedPpe = type.suggestedPpe.filter((item) => !data.ppe.includes(item))

  const updateIsolation = (id: string, patch: Partial<PermitIsolation>) => setData({ isolations: data.isolations.map((point) => (point.id === id ? { ...point, ...patch } : point)) })
  const updateGas = (id: string, patch: Partial<PermitGasTest>) => setData({ gasTests: data.gasTests.map((reading) => (reading.id === id ? { ...reading, ...patch } : reading)) })
  const gasKeys: GasKey[] = ['o2', 'lel', 'h2s', 'co']

  return (
    <div className="space-y-4">
      {scope === 'none' && <InlineAlert tone="info" title="You can read this permit but not change it">{lockedMessage(permit)}</InlineAlert>}
      {scope === 'checklist' && <InlineAlert tone="info" title="Safety check">The work details are locked by the receiver’s signature. You can correct hazards, PPE, isolation and gas tests, and complete the checklist.</InlineAlert>}
      {gasOnly && <InlineAlert tone="info" title="Gas re-test">This permit is signed. You can add new gas test readings while work goes on. Earlier readings stay as signed.</InlineAlert>}

      <Section title="Work details" description="What work, where, and when. The permit is valid only for this place and time." locked={!full}>
        <div className="grid gap-3.5 sm:grid-cols-2">
          <SelectField label="Permit type" value={record.permitType} onChange={(value) => value && setRecord({ permitType: value })} options={catalog.types.map((entry) => ({ value: entry.type, label: entry.title }))} disabled={!full} required />
          <SelectField label="Risk level" value={record.risk} onChange={(value) => setRecord({ risk: value })} options={catalog.riskLevels.map((risk) => ({ value: risk, label: risk }))} disabled={!full} />
          {typeChanged && full && (
            <div className="sm:col-span-2"><InlineAlert tone="info" title={`Changing to ${catalog.types.find((entry) => entry.type === record.permitType)?.title ?? record.permitType}`}>When you save, the checklist and the extra questions change to this permit type. Answers for the same items are kept.</InlineAlert></div>
          )}
          <div className="sm:col-span-2"><TextField label="Title of the work" value={record.name} onChange={(value) => setRecord({ name: value })} disabled={!full} required maxLength={160} placeholder="e.g. Welding of MS railing at Block B terrace" /></div>
          <TextField label="Exact location" value={record.location} onChange={(value) => setRecord({ location: value })} disabled={!full} required maxLength={160} placeholder="e.g. Block B, 14th floor, east staircase" />
          <TextField label="Permit receiver" value={record.owner} onChange={(value) => setRecord({ owner: value })} disabled={!full} required maxLength={120} placeholder="Person in charge of the work party" />
          <div className="sm:col-span-2"><TextField label="Description of work" value={record.description} onChange={(value) => setRecord({ description: value })} disabled={!full} required multiline maxLength={2000} placeholder="Step by step: what will be done and how." /></div>
          <div>
            <label className="label" htmlFor="ptw-valid-from">Valid from<span className="text-critical" aria-hidden="true"> *</span></label>
            <input id="ptw-valid-from" type="datetime-local" className="field" value={isoToSiteInput(data.validFromAt, timeZone)} onChange={(event) => setData({ validFromAt: siteInputToIso(event.target.value, timeZone) })} disabled={!full} aria-required="true" />
          </div>
          <div>
            <label className="label" htmlFor="ptw-valid-to">Valid to<span className="text-critical" aria-hidden="true"> *</span></label>
            <input id="ptw-valid-to" type="datetime-local" className="field" value={isoToSiteInput(data.validToAt, timeZone)} onChange={(event) => setData({ validToAt: siteInputToIso(event.target.value, timeZone) })} disabled={!full} aria-required="true" />
          </div>
          <p className={cn('text-[11.5px] sm:col-span-2', duration !== null && (duration <= 0 || duration > catalog.limits.maxValidityHours) ? 'font-semibold text-critical' : 'text-ink-3')} aria-live="polite">
            {duration === null ? `A permit can be valid for up to ${catalog.limits.maxValidityHours} hours.`
              : duration <= 0 ? 'The end time must be after the start time.'
                : duration > catalog.limits.maxValidityHours ? `This is ${Math.round(duration * 10) / 10} hours. A permit can be valid for up to ${catalog.limits.maxValidityHours} hours.`
                  : `Valid for ${Math.round(duration * 10) / 10} hours.`}
            {zoneDiffers ? ` Times are site time (${timeZone}).` : ''}
          </p>
          <TextField label="Contractor / work party" value={record.workParty} onChange={(value) => setRecord({ workParty: value })} disabled={!full} maxLength={120} placeholder="e.g. ABC Fabricators, team of 4" />
          <TextField label="Emergency contact" value={data.emergencyContact} onChange={(value) => setData({ emergencyContact: value })} disabled={!full} maxLength={160} placeholder="Name and phone number" />
          <div className="sm:col-span-2"><TextField label="Tools and equipment" value={data.equipment} onChange={(value) => setData({ equipment: value })} disabled={!full} multiline maxLength={1000} placeholder="e.g. Welding set, fire blanket, 6 kg DCP extinguisher" /></div>
        </div>
      </Section>

      {type.fields.length > 0 && (
        <Section title={`${type.title}: extra details`} description={typeChanged ? 'Save first to see the questions for the new permit type.' : 'Questions from the company form for this permit type.'} locked={!full}>
          <div className="grid gap-3.5 sm:grid-cols-2">
            {type.fields.map((field) => {
              const value = data.typeFields[field.key]
              const setField = (next: string | string[]) => setData({ typeFields: { ...data.typeFields, [field.key]: next } })
              const disabled = !full || typeChanged
              if (field.kind === 'select') return <SelectField key={field.key} label={field.label} value={typeof value === 'string' ? value : ''} onChange={setField} options={(field.options ?? []).map((option) => ({ value: option, label: option }))} disabled={disabled} required={field.required} />
              if (field.kind === 'multi') {
                return (
                  <div key={field.key} className="sm:col-span-2">
                    <span className="label">{field.label}</span>
                    <ToggleChips label={field.label} options={field.options ?? []} selected={Array.isArray(value) ? value : []} onChange={setField} disabled={disabled} />
                  </div>
                )
              }
              return (
                <div key={field.key} className={field.kind === 'textarea' ? 'sm:col-span-2' : undefined}>
                  <TextField label={field.label} value={typeof value === 'string' ? value : ''} onChange={setField} disabled={disabled} required={field.required} multiline={field.kind === 'textarea'} placeholder={field.placeholder} maxLength={field.kind === 'textarea' ? 1000 : 300} />
                </div>
              )
            })}
          </div>
        </Section>
      )}

      <Section title="Workers" description="Everyone who will work under this permit." locked={!full}>
        <div className="space-y-2">
          {data.workers.length === 0 && <p className="text-[12px] text-ink-3">No workers added. Add them here, or name the contractor above.</p>}
          {data.workers.map((worker, index) => (
            <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)_auto] items-end gap-2">
              <div>
                <label className="sr-only" htmlFor={`ptw-worker-${index}`}>Worker {index + 1} name</label>
                <input id={`ptw-worker-${index}`} className="field" value={worker.name} maxLength={80} placeholder={`Worker ${index + 1} name`} disabled={!full}
                  onChange={(event) => setData({ workers: data.workers.map((entry, position) => (position === index ? { ...entry, name: event.target.value } : entry)) })} />
              </div>
              <div>
                <label className="sr-only" htmlFor={`ptw-worker-id-${index}`}>Worker {index + 1} ID or pass number</label>
                <input id={`ptw-worker-id-${index}`} className="field" value={worker.idNo} maxLength={40} placeholder="ID / pass no." disabled={!full}
                  onChange={(event) => setData({ workers: data.workers.map((entry, position) => (position === index ? { ...entry, idNo: event.target.value } : entry)) })} />
              </div>
              <IconButton label={`Remove worker ${index + 1}`} disabled={!full} onClick={() => setData({ workers: data.workers.filter((_, position) => position !== index) })}><Trash2 size={15} /></IconButton>
            </div>
          ))}
          {full && <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={() => setData({ workers: [...data.workers, { name: '', idNo: '' }] })} disabled={data.workers.length >= 60}>Add worker</Button>}
        </div>
      </Section>

      <Section title="Hazards and precautions" description="Tick every hazard at the work spot, then write how each one is controlled." locked={!safety}>
        <div className="space-y-3">
          <ToggleChips label="Hazards" options={catalog.hazards} selected={data.hazards} onChange={(hazards) => setData({ hazards })} disabled={!safety} suggested={type.suggestedHazards} />
          {safety && missingSuggestedHazards.length > 0 && (
            <Button size="xs" variant="ghost" icon={<Sparkles size={13} />} onClick={() => setData({ hazards: [...data.hazards, ...missingSuggestedHazards] })}>Tick the usual hazards for {type.title.toLowerCase()}</Button>
          )}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <TextField label="Other hazards" value={data.hazardsOther} onChange={(value) => setData({ hazardsOther: value })} disabled={!safety} placeholder="Anything not in the list" />
            <div className="sm:col-span-2"><TextField label="Precautions to be taken" value={data.precautions} onChange={(value) => setData({ precautions: value })} disabled={!safety} multiline maxLength={2000} placeholder="e.g. Barricade 5 m around the spot, remove combustibles, fire watcher with extinguisher." /></div>
          </div>
        </div>
      </Section>

      <Section title="Personal protective equipment (PPE)" description="Tick the PPE every worker must wear." locked={!safety}>
        <div className="space-y-3">
          <ToggleChips label="PPE" options={catalog.ppe} selected={data.ppe} onChange={(ppe) => setData({ ppe })} disabled={!safety} suggested={type.suggestedPpe} />
          {safety && missingSuggestedPpe.length > 0 && (
            <Button size="xs" variant="ghost" icon={<Sparkles size={13} />} onClick={() => setData({ ppe: [...data.ppe, ...missingSuggestedPpe] })}>Tick the usual PPE for {type.title.toLowerCase()}</Button>
          )}
          <TextField label="Other PPE" value={data.ppeOther} onChange={(value) => setData({ ppeOther: value })} disabled={!safety} placeholder="Anything not in the list" />
        </div>
      </Section>

      <Section title="Isolation and lock-out / tag-out" description="Power, pipelines or machines that must be switched off and locked before work." locked={!safety}>
        <div className="space-y-3">
          <label className="flex items-center gap-2.5 text-[12.5px] font-semibold text-ink">
            <Switch checked={data.isolationRequired} onCheckedChange={(checked) => setData({ isolationRequired: checked, isolations: checked && !data.isolations.length ? [{ id: newId(), point: '', kind: catalog.isolationKinds[0], lockNo: '', tagNo: '', isolatedBy: '', verified: false }] : data.isolations })} disabled={!safety} aria-label="Isolation needed" />
            Isolation needed {type.isolation ? <Badge tone="warning">Usual for this permit</Badge> : null}
          </label>
          {data.isolationRequired && (
            <div className="space-y-2.5">
              {data.isolations.map((point, index) => (
                <div key={point.id} className="rounded-xl border border-line bg-surface-2/40 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-ink-3">Point {index + 1}</span>
                    {safety && <IconButton label={`Remove isolation point ${index + 1}`} onClick={() => setData({ isolations: data.isolations.filter((entry) => entry.id !== point.id) })}><Trash2 size={14} /></IconButton>}
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <div className="sm:col-span-2"><TextField label="Isolation point" value={point.point} onChange={(value) => updateIsolation(point.id, { point: value })} disabled={!safety} maxLength={160} placeholder="e.g. DB-3 incomer, 2nd floor" /></div>
                    <SelectField label="Type" value={point.kind} onChange={(value) => updateIsolation(point.id, { kind: value || catalog.isolationKinds[0] })} options={catalog.isolationKinds.map((kind) => ({ value: kind, label: kind }))} disabled={!safety} />
                    <TextField label="Lock no." value={point.lockNo} onChange={(value) => updateIsolation(point.id, { lockNo: value })} disabled={!safety} maxLength={40} />
                    <TextField label="Tag no." value={point.tagNo} onChange={(value) => updateIsolation(point.id, { tagNo: value })} disabled={!safety} maxLength={40} />
                    <TextField label="Isolated by" value={point.isolatedBy} onChange={(value) => updateIsolation(point.id, { isolatedBy: value })} disabled={!safety} maxLength={80} />
                  </div>
                  <label className="mt-2.5 flex items-center gap-2 text-[12px] font-semibold text-ink-2">
                    <Checkbox checked={point.verified} onCheckedChange={(checked) => updateIsolation(point.id, { verified: checked === true })} disabled={!safety} aria-label={`Isolation point ${index + 1} tested and checked dead`} />
                    Tested and checked dead / safe
                  </label>
                </div>
              ))}
              {safety && <Button size="sm" variant="secondary" icon={<Plus size={14} />} disabled={data.isolations.length >= 20} onClick={() => setData({ isolations: [...data.isolations, { id: newId(), point: '', kind: catalog.isolationKinds[0], lockNo: '', tagNo: '', isolatedBy: '', verified: false }] })}>Add isolation point</Button>}
            </div>
          )}
        </div>
      </Section>

      {type.gasTest && (
        <Section
          title="Gas test readings"
          icon={<Wind size={15} className="text-info" aria-hidden="true" />}
          description={`Safe limits: ${gasKeys.map((key) => `${catalog.gasLimits[key].label} ${gasLimitText(catalog.gasLimits[key], key)}`).join(' · ')}. The last reading must be safe before approval.`}
          locked={!safety && !gasOnly}
        >
          <div className="space-y-2.5">
            {data.gasTests.length === 0 && <p className="text-[12px] text-ink-3">No gas test yet.</p>}
            {data.gasTests.map((reading, index) => {
              const editable = safety || (gasOnly && !savedGasIds.has(reading.id))
              const result = gasReadingResult(reading, record.permitType, catalog.gasLimits)
              const touched = gasKeys.some((key) => reading[key] !== null)
              return (
                <div key={reading.id} className="rounded-xl border border-line bg-surface-2/40 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-ink-3">Reading {index + 1}{!editable ? ` · ${formatSiteTime(reading.at, timeZone)}` : ''}</span>
                    <span className="flex items-center gap-2">
                      {touched && <Badge tone={result.pass ? 'success' : 'critical'} dot>{result.pass ? 'Safe' : result.issues[0]}</Badge>}
                      {editable && <IconButton label={`Remove gas reading ${index + 1}`} onClick={() => setData({ gasTests: data.gasTests.filter((entry) => entry.id !== reading.id) })}><Trash2 size={14} /></IconButton>}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                    <div className="col-span-2">
                      <label className="label" htmlFor={`gas-at-${reading.id}`}>Time tested</label>
                      <input id={`gas-at-${reading.id}`} type="datetime-local" className="field" value={isoToSiteInput(reading.at, timeZone)} disabled={!editable}
                        onChange={(event) => updateGas(reading.id, { at: siteInputToIso(event.target.value, timeZone) || reading.at })} />
                    </div>
                    {gasKeys.map((key) => (
                      <div key={key}>
                        <label className="label" htmlFor={`gas-${key}-${reading.id}`}>{catalog.gasLimits[key].label.replace(/ \(.+\)/, '')} <span className="font-normal normal-case text-ink-3">{catalog.gasLimits[key].unit}</span></label>
                        <input id={`gas-${key}-${reading.id}`} type="number" inputMode="decimal" step="0.1" min="0" className="field" value={reading[key] ?? ''} disabled={!editable}
                          onChange={(event) => updateGas(reading.id, { [key]: event.target.value === '' ? null : Number(event.target.value) })} />
                      </div>
                    ))}
                    <div className="col-span-2 sm:col-span-6"><TextField label="Tested by" value={reading.testedBy} onChange={(value) => updateGas(reading.id, { testedBy: value })} disabled={!editable} maxLength={80} placeholder="Name of the gas tester" /></div>
                  </div>
                </div>
              )
            })}
            {(safety || gasOnly) && (
              <Button size="sm" variant="secondary" icon={<Plus size={14} />} disabled={data.gasTests.length >= 40}
                onClick={() => setData({ gasTests: [...data.gasTests, { id: newId(), at: new Date().toISOString(), o2: null, lel: null, h2s: null, co: null, testedBy: '' }] })}>
                Add gas reading
              </Button>
            )}
          </div>
        </Section>
      )}

      <Section title="Safety officer’s remarks" description="Any extra condition for this work, written by the safety officer." locked={!safety}>
        <TextField label="Remarks" value={data.safetyRemarks} onChange={(value) => setData({ safetyRemarks: value })} disabled={!safety} multiline maxLength={1000} placeholder="e.g. Stop work if wind speed goes above 30 km/h." />
      </Section>
    </div>
  )
}

const ANSWERS: Array<{ value: Exclude<PermitAnswer, ''>; label: string; on: string }> = [
  { value: 'yes', label: 'Yes', on: 'border-success bg-success text-white' },
  { value: 'no', label: 'No', on: 'border-critical bg-critical text-white' },
  { value: 'na', label: 'N/A', on: 'border-ink-3 bg-ink-3 text-surface' },
]

export function PermitChecklistEditor({ permit, draft, onChange, editable }: {
  permit: PermitPayload
  draft: PermitDraft
  onChange: (draft: PermitDraft) => void
  editable: boolean
}) {
  const [filter, setFilter] = useState<'all' | 'open'>('all')
  const items = draft.checklist
  const typeChanged = draft.record.permitType !== permit.document.permitType
  const counts = useMemo(() => {
    const mandatory = items.filter((item) => item.mandatory)
    return {
      answered: items.filter((item) => item.answer).length,
      yes: items.filter((item) => item.answer === 'yes').length,
      no: items.filter((item) => item.answer === 'no').length,
      na: items.filter((item) => item.answer === 'na').length,
      mandatory: mandatory.length,
      mandatoryYes: mandatory.filter((item) => item.answer === 'yes').length,
      needRemark: items.filter((item) => item.answer === 'no' && !item.remark.trim()).length,
    }
  }, [items])
  const needsWork = (item: PermitChecklistItem) => !item.answer || (item.answer === 'no' && !item.remark.trim()) || (item.mandatory && item.answer !== 'yes')
  const shown = filter === 'open' ? items.filter(needsWork) : items
  const update = (id: string, patch: Partial<PermitChecklistItem>) => onChange({ ...draft, checklist: items.map((item) => (item.id === id ? { ...item, ...patch } : item)) })
  const source = permit.document.checklistSource
  const headings = sectionHeadings(shown)

  return (
    <div className="space-y-4">
      {!editable && <InlineAlert tone="info" title="The checklist is locked">{lockedMessage(permit)}</InlineAlert>}
      {typeChanged && <InlineAlert tone="warning" title="Save first">You changed the permit type. Save, and the checklist for the new type will appear here.</InlineAlert>}

      <section className="surface rounded-2xl p-4 sm:p-5" aria-label="Checklist progress">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-[15px] font-semibold text-ink">Compliance checklist</h3>
            <p className="mt-0.5 text-[12px] text-ink-3">
              {source.kind === 'company' ? `Company checklist${source.sourceName ? ` from ${source.sourceName}` : ''}` : `Built-in checklist${permit.type.sourceForm ? ` from form ${permit.type.sourceForm}` : ''}`}.
              {' '}Items marked <span className="font-bold text-critical">Must</span> need “Yes” before approval. Write a remark for every “No”.
            </p>
          </div>
          <SegmentedControl size="sm" value={filter} onChange={setFilter} options={[{ value: 'all', label: `All ${items.length}` }, { value: 'open', label: `Needs attention ${items.filter(needsWork).length}` }]} />
        </div>
        <div className="mt-3.5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <ProgressBar value={items.length ? (counts.answered / items.length) * 100 : 0} tone={counts.answered === items.length ? 'success' : 'gold'} label={`${counts.answered} of ${items.length} answered`} />
          <div className="flex flex-wrap gap-1.5 text-[11.5px]">
            <Badge tone="neutral">{counts.answered}/{items.length} answered</Badge>
            <Badge tone={counts.mandatoryYes === counts.mandatory ? 'success' : 'warning'}>Must items Yes {counts.mandatoryYes}/{counts.mandatory}</Badge>
            {counts.no > 0 && <Badge tone="critical">{counts.no} No</Badge>}
            {counts.needRemark > 0 && <Badge tone="critical" icon={<CircleAlert size={11} />}>{counts.needRemark} need a remark</Badge>}
          </div>
        </div>
      </section>

      {shown.length === 0 ? (
        <div className="surface rounded-2xl p-6 text-center text-[13px] text-ink-2">
          <Check className="mx-auto mb-2 text-success" size={22} aria-hidden="true" />
          Every item is answered and every Must item is “Yes”.
        </div>
      ) : (
        <ol className="surface divide-y divide-line-soft overflow-hidden rounded-2xl" aria-label="Checklist items">
          {shown.map((item, position) => {
            const number = items.indexOf(item) + 1
            const header = headings[position]
            const remarkNeeded = item.answer === 'no' && !item.remark.trim()
            return (
              <li key={item.id}>
                {header ? <div className="bg-surface-2/70 px-4 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-info sm:px-5">{header}</div> : null}
                <fieldset className={cn('grid gap-2.5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:px-5', item.answer === 'no' && 'bg-critical-soft/40')} disabled={!editable || typeChanged}>
                  <legend className="sr-only">Item {number}: {item.text}{item.mandatory ? ' (must be Yes)' : ''}</legend>
                  <div className="flex min-w-0 gap-2.5" aria-hidden="true">
                    <span className="mt-0.5 w-6 shrink-0 text-right font-mono text-[11px] text-ink-3">{number}</span>
                    <p className="min-w-0 text-[13px] leading-relaxed text-ink">
                      {item.text}
                      {item.mandatory ? <span className="ml-1.5 inline-block rounded bg-critical-soft px-1.5 py-0.5 align-middle text-[9.5px] font-extrabold uppercase tracking-wide text-critical">Must</span> : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 pl-8 sm:pl-0">
                    {ANSWERS.map((answer) => {
                      const checked = item.answer === answer.value
                      const blocked = answer.value === 'na' && item.mandatory
                      return (
                        <label
                          key={answer.value}
                          title={blocked ? 'Must items cannot be N/A' : undefined}
                          className={cn(
                            'relative inline-flex h-9 min-w-[54px] cursor-pointer select-none items-center justify-center rounded-lg border px-3 text-[12px] font-bold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold-bright has-[:focus-visible]:ring-offset-1',
                            checked ? answer.on : 'border-line bg-surface text-ink-2 hover:bg-surface-3',
                            (blocked || !editable || typeChanged) && 'cursor-not-allowed opacity-45 hover:bg-surface',
                          )}
                        >
                          <input type="radio" className="sr-only" name={`answer-${item.id}`} value={answer.value} checked={checked} disabled={blocked} onChange={() => update(item.id, { answer: answer.value })} aria-label={`${answer.label} for item ${number}`} />
                          {answer.label}
                        </label>
                      )
                    })}
                  </div>
                  <div className="pl-8 sm:col-span-2">
                    <label className="sr-only" htmlFor={`remark-${item.id}`}>Remark for item {number}</label>
                    <input
                      id={`remark-${item.id}`} className={cn('field h-9 text-[12.5px]', remarkNeeded && 'border-critical')} value={item.remark} maxLength={300}
                      placeholder={item.answer === 'no' ? 'Remark needed: what is wrong and what will be done?' : 'Remark (optional)'}
                      aria-invalid={remarkNeeded || undefined}
                      onChange={(event) => update(item.id, { remark: event.target.value })}
                    />
                  </div>
                </fieldset>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
