import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import type { FieldPath } from 'react-hook-form'
import { z } from 'zod'
import { useApp } from '../../lib/app-context'
import { ApiError, createRecord, updateRecord } from '../../lib/api'
import { sentenceLabel, type NavCreateConfig } from '../../lib/navigation'
import { mergeMetaFromForm, metaFieldsForType, metaToFormValues, recordFormPolicy, recordTypeLabel } from '../../lib/record-meta'
import { registerDefinition } from '../../lib/registers'
import type { RecordRow } from '../../lib/types'
import { cn, generateCode, todayISO } from '../../lib/utils'
import { Button } from '../ui/primitives'
import { FieldError } from '../ui/controls'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { InlineAlert } from '../ui/states'
import { useToast } from '../ui/toast'

const schema = z.object({
  name: z.string().trim().min(3, 'Enter at least 3 characters.').max(140, 'Keep this under 140 characters.'),
  code: z.string().trim().max(40, 'Keep the reference under 40 characters.').regex(/^$|^[A-Za-z0-9][A-Za-z0-9-]*$/, 'Use letters, numbers and hyphens only.'),
  owner: z.string().trim().min(2, 'Enter a name or a team.').max(100, 'Keep this under 100 characters.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.'),
  priority: z.enum(['Low', 'Medium', 'High', 'Critical']),
  trade: z.string().trim().max(80, 'Keep the trade under 80 characters.'),
  location: z.string().trim().max(120, 'Keep the location under 120 characters.'),
  description: z.string().trim().max(1200, 'Keep the description under 1200 characters.'),
  meta: z.record(z.string(), z.string()),
})

type FormInput = z.input<typeof schema>
type FormOutput = z.output<typeof schema>

export interface RecordFormDialogProps {
  open: boolean
  onClose: () => void
  mode: 'create' | 'edit'
  config?: NavCreateConfig
  record?: RecordRow | null
  onSaved?: (record: RecordRow) => void
  defaultName?: string
}

export function RecordFormDialog({ open, onClose, mode, config, record, onSaved, defaultName }: RecordFormDialogProps) {
  const { projectId, projects, setProjectId, navigate } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const isEdit = mode === 'edit' && Boolean(record)
  const type = isEdit ? record!.type : config?.type ?? 'observation'
  const module = isEdit ? record!.module : config?.module ?? recordTypeLabel(type)
  const status = isEdit ? record!.status : config?.status ?? 'Open'
  const metaFields = useMemo(() => metaFieldsForType(type), [type])
  const definition = useMemo(() => registerDefinition(type), [type])
  const policy = useMemo(() => recordFormPolicy(type), [type])
  const isProject = type === 'project'
  const activeProject = projects.find((project) => project.id === projectId)
  const readOnlyScope = projectId === 'all'

  const defaults = useMemo<FormInput>(() => ({
    name: isEdit ? record!.name : defaultName ?? '',
    code: isEdit ? record!.code : isProject ? generateCode(config?.prefix ?? 'PR') : '',
    owner: isEdit ? record!.owner : '',
    date: isEdit ? record!.date : todayISO(),
    priority: (isEdit ? record!.priority : type === 'incident' || type === 'permit' ? 'High' : 'Medium') as FormInput['priority'],
    trade: isEdit ? record!.trade ?? '' : '',
    location: isEdit ? record!.location ?? '' : policy.location ? activeProject?.location ?? '' : '',
    description: isEdit ? record!.description ?? '' : '',
    meta: isEdit ? metaToFormValues(type, record!.meta) : metaToFormValues(type, {}),
  }), [isEdit, record, type, config, defaultName, activeProject?.location, policy.location, isProject])

  const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  })

  useEffect(() => {
    if (open) reset(defaults)
  }, [open, defaults, reset])

  const onSubmit = handleSubmit(async (raw) => {
    const values = { ...raw, code: raw.code.trim().toUpperCase() }
    const missing = metaFields.find((field) => field.required && !(values.meta[field.key] ?? '').trim())
    if (missing) {
      setError(`meta.${missing.key}` as FieldPath<FormInput>, { type: 'required', message: `Fill in ${sentenceLabel(missing.label)}.` }, { shouldFocus: true })
      return
    }
    if (isProject && !values.code) {
      setError('code', { type: 'required', message: 'Enter a reference for the project, such as PR-2026-030.' }, { shouldFocus: true })
      return
    }
    // Fields hidden by this module's form policy are never sent from the form: existing values are preserved on edit,
    // and new records of other types are created without a permit-only work location or trade.
    const trade = policy.trade ? values.trade : isEdit ? record!.trade ?? '' : ''
    const location = policy.location ? values.location : isEdit ? record!.location ?? '' : ''
    const meta = mergeMetaFromForm(type, values.meta, isEdit ? record!.meta : {})
    if (isProject) {
      meta.client = String(meta.client ?? '')
      meta.progress = Number.isFinite(Number(meta.progress)) ? Number(meta.progress) : 0
    }
    try {
      if (isEdit && record) {
        const response = await updateRecord(record.id, {
          name: values.name, code: values.code, owner: values.owner, date: values.date, priority: values.priority,
          trade, location, description: values.description, meta,
        })
        toast.success(`${response.record.code} saved`)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['records'] }),
          queryClient.invalidateQueries({ queryKey: ['record', record.id] }),
          queryClient.invalidateQueries({ queryKey: ['record-history', record.id] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
          queryClient.invalidateQueries({ queryKey: ['overview'] }),
          queryClient.invalidateQueries({ queryKey: ['ai-conversations'] }),
        ])
        onSaved?.(response.record)
        onClose()
      } else {
        const response = await createRecord({
          module, type, name: values.name, owner: values.owner, status, date: values.date,
          priority: values.priority, trade, location, description: values.description, meta,
          ...(values.code ? { code: values.code } : {}),
        })
        toast.success(`${response.record.code} created`)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['records'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
          queryClient.invalidateQueries({ queryKey: ['overview'] }),
          queryClient.invalidateQueries({ queryKey: ['projects'] }),
          queryClient.invalidateQueries({ queryKey: ['context'] }),
          queryClient.invalidateQueries({ queryKey: ['notifications'] }),
        ])
        onSaved?.(response.record)
        onClose()
        if (isProject) {
          setProjectId(response.record.code)
          navigate('project-overview')
        }
      }
    } catch (caught) {
      const error = caught as ApiError
      const message = error instanceof ApiError && error.details.length ? `${error.message} ${error.details.join(' ')}` : (caught as Error).message
      toast.error(isEdit ? 'The changes were not saved' : 'The record was not created', message)
    }
  })

  const title = isEdit ? `Edit ${sentenceLabel(recordTypeLabel(type))}` : config?.label ?? `New ${sentenceLabel(recordTypeLabel(type))}`
  const nameLabel = isProject ? 'Project name' : type === 'permit' ? 'Title of the work' : definition?.nameLabel ?? 'Title'
  const ownerLabel = isProject ? 'Project manager' : definition?.ownerLabel ?? 'Owner'
  const dateLabel = isProject ? 'Target completion' : config?.dateLabel ?? definition?.dateLabel ?? 'Date'
  const required = <span className="text-critical" aria-hidden="true">*</span>

  const referenceField = (
    <div>
      <label htmlFor="rf-code" className="label">Reference {isEdit || isProject ? required : <span className="font-medium text-ink-3">(optional)</span>}</label>
      <input id="rf-code" {...register('code')} className="field tabular" placeholder={isEdit || isProject ? undefined : 'Given on save'} aria-invalid={Boolean(errors.code)} autoComplete="off" spellCheck={false} />
      <FieldError message={errors.code?.message} />
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !isSubmitting) onClose() }}>
      <DialogContent variant="wide" className="max-w-[660px]" onOpenAutoFocus={(event) => event.preventDefault()} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <form onSubmit={onSubmit} noValidate>
          <DialogBody className="space-y-4">
            {readOnlyScope && !isEdit && <InlineAlert tone="warning">All projects are shown. Choose one project, then add the record.</InlineAlert>}

            <div>
              <label htmlFor="rf-name" className="label">{nameLabel} {required}</label>
              <input id="rf-name" {...register('name')} className="field" aria-invalid={Boolean(errors.name)} autoComplete="off" />
              <FieldError message={errors.name?.message} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {isProject && referenceField}
              <div>
                <label htmlFor="rf-owner" className="label">{ownerLabel} {required}</label>
                <input id="rf-owner" {...register('owner')} className="field" aria-invalid={Boolean(errors.owner)} autoComplete="off" />
                <FieldError message={errors.owner?.message} />
              </div>
              <div>
                <label htmlFor="rf-date" className="label">{dateLabel} {required}</label>
                <input id="rf-date" type="date" {...register('date')} className="field" aria-invalid={Boolean(errors.date)} />
                <FieldError message={errors.date?.message} />
              </div>
              {!isProject && (
                <div>
                  <label htmlFor="rf-priority" className="label">Priority</label>
                  <select id="rf-priority" {...register('priority')} className="field">
                    {['Low', 'Medium', 'High', 'Critical'].map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </div>
              )}
              {(isProject || policy.location) && (
                <div>
                  <label htmlFor="rf-location" className="label">{isProject ? 'Site location' : 'Location on site'}</label>
                  <input id="rf-location" {...register('location')} className="field" aria-invalid={Boolean(errors.location)} />
                  <FieldError message={errors.location?.message} />
                </div>
              )}
              {!isProject && policy.trade && (
                <div>
                  <label htmlFor="rf-trade" className="label">Trade</label>
                  <input id="rf-trade" {...register('trade')} className="field" aria-invalid={Boolean(errors.trade)} />
                  <FieldError message={errors.trade?.message} />
                </div>
              )}
              {metaFields.map((field) => {
                const fieldError = (errors.meta as Record<string, { message?: string }> | undefined)?.[field.key]?.message
                const id = `rf-meta-${field.key}`
                return (
                  <div key={field.key} className={cn((field.wide || field.type === 'textarea') && 'sm:col-span-2')}>
                    <label htmlFor={id} className="label">{field.label} {field.required && required}</label>
                    {field.type === 'select' ? (
                      <select id={id} {...register(`meta.${field.key}`)} className="field" aria-invalid={Boolean(fieldError)}>
                        <option value="">{field.required ? 'Choose one' : 'Not specified'}</option>
                        {field.options?.map((option) => <option key={option} value={option}>{option}</option>)}
                      </select>
                    ) : field.type === 'textarea' ? (
                      <textarea id={id} rows={3} {...register(`meta.${field.key}`)} className="field" placeholder={field.placeholder?.replace(/\s·\s/g, ', ')} aria-invalid={Boolean(fieldError)} />
                    ) : (
                      <input id={id} type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'} {...register(`meta.${field.key}`)} className="field" placeholder={field.placeholder?.replace(/\s·\s/g, ', ')} aria-invalid={Boolean(fieldError)} />
                    )}
                    <FieldError message={fieldError} />
                  </div>
                )
              })}
            </div>

            <div>
              <label htmlFor="rf-description" className="label">Description</label>
              <textarea id="rf-description" rows={3} {...register('description')} className="field" aria-invalid={Boolean(errors.description)} />
              <FieldError message={errors.description?.message} />
            </div>

            {!isProject && <div className="sm:max-w-[calc(50%-0.5rem)]">{referenceField}</div>}
          </DialogBody>

          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" variant="primary" loading={isSubmitting} disabled={readOnlyScope && !isEdit}>{isProject && !isEdit ? 'Create project' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
