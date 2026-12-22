import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import type { FieldPath } from 'react-hook-form'
import { z } from 'zod'
import { useApp } from '../../lib/app-context'
import { ApiError, createRecord, updateRecord } from '../../lib/api'
import type { NavCreateConfig } from '../../lib/navigation'
import { mergeMetaFromForm, metaFieldsForType, metaToFormValues, recordFormPolicy, recordTypeLabel } from '../../lib/record-meta'
import type { RecordRow } from '../../lib/types'
import { cn, generateCode, todayISO } from '../../lib/utils'
import { Button } from '../ui/primitives'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { InlineAlert } from '../ui/states'
import { useToast } from '../ui/toast'

const schema = z.object({
  name: z.string().trim().min(3, 'Enter a descriptive title (at least 3 characters)').max(140, 'Keep the title under 140 characters'),
  code: z.string().trim().max(40, 'Reference is too long').regex(/^$|^[A-Za-z0-9][A-Za-z0-9-]*$/, 'Use letters, numbers and hyphens only'),
  owner: z.string().trim().min(2, 'Enter an owner or responsible team').max(100, 'Owner is too long'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date'),
  priority: z.enum(['Low', 'Medium', 'High', 'Critical']),
  trade: z.string().trim().max(80, 'Trade is too long'),
  location: z.string().trim().max(120, 'Location is too long'),
  description: z.string().trim().max(1200, 'Keep the description under 1200 characters'),
  meta: z.record(z.string(), z.string()),
})

type FormInput = z.input<typeof schema>
type FormOutput = z.output<typeof schema>

const ownerSuggestions = ['Safety Manager', 'Safety Officer', 'Project Control', 'QA/QC', 'Lift Division', 'Tunnelling JV', 'MEP Team 4', 'Civil Zone 2', 'Anand R.', 'Kavya M.', 'David Raj', 'Meera S.']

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

  const { register, handleSubmit, reset, watch, setError, formState: { errors, isSubmitting } } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  })

  useEffect(() => {
    if (open) reset(defaults)
  }, [open, defaults, reset])

  const watchedName = watch('name')
  const watchedPriority = watch('priority')

  const onSubmit = handleSubmit(async (raw) => {
    const values = { ...raw, code: raw.code.trim().toUpperCase() }
    const missing = metaFields.find((field) => field.required && !(values.meta[field.key] ?? '').trim())
    if (missing) {
      setError(`meta.${missing.key}` as FieldPath<FormInput>, { type: 'required', message: `${missing.label} is required` })
      toast.error('Complete the required details', `${missing.label} is required for ${recordTypeLabel(type)}.`)
      return
    }
    if (isProject && !values.code) {
      setError('code', { type: 'required', message: 'Reference is required' })
      toast.error('Reference is required', 'Enter a unique project reference such as PR-2026-030.')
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
        toast.success('Record updated', `${response.record.code}, ${response.record.name}`)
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
        toast.success(`${response.record.code} created`, isProject ? 'Switching to the new project workspace.' : `${response.record.name} saved with status “${response.record.status}”.`)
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
      toast.error(isEdit ? 'Could not update record' : 'Could not create record', message)
    }
  })

  const title = isEdit ? `Edit ${recordTypeLabel(type)}` : config?.label ?? `New ${recordTypeLabel(type)}`

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !isSubmitting) onClose() }}>
      <DialogContent variant="wide" className="max-w-[660px]" onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {isEdit ? `${record?.code}, ${activeProject?.name ?? 'Current project'}` : readOnlyScope ? 'You are viewing all projects. Choose one project to create records.' : `Will be created in ${activeProject?.name ?? 'the active project'} (${module}) with status “${status}”.`}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} noValidate>
          <DialogBody className="space-y-4">
            {readOnlyScope && !isEdit && <InlineAlert tone="warning" title="Choose a project first">You are viewing all projects. Pick one project in the top bar before creating a record.</InlineAlert>}

            <div>
              <label htmlFor="rf-name" className="label">{isProject ? 'Project name' : 'Title'} <span className="text-critical">*</span></label>
              <input id="rf-name" {...register('name')} className="field" placeholder={isProject ? 'e.g. Phase III Depot Expansion' : `e.g. ${recordTypeLabel(type)} at Zone B laydown`} aria-invalid={Boolean(errors.name)} autoComplete="off" />
              {errors.name && <p className="mt-1 text-label font-medium text-critical" role="alert">{errors.name.message}</p>}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="rf-code" className="label">Reference {isEdit || isProject ? <span className="text-critical">*</span> : <span className="font-medium text-ink-3">(optional)</span>}</label>
                <input id="rf-code" {...register('code')} className="field font-mono" placeholder={isEdit ? 'REF-2026-001' : config?.prefix ? `Assigned on save, like ${config.prefix}-2026-001` : 'Assigned on save'} aria-invalid={Boolean(errors.code)} autoComplete="off" spellCheck={false} />
                {errors.code ? <p className="mt-1 text-label font-medium text-critical" role="alert">{errors.code.message}</p> : <p className="mt-1 text-meta text-ink-3">{isEdit ? 'Unique in this project.' : isProject ? 'Unique project code used as its reference.' : 'Leave blank and the next number is assigned for you.'}</p>}
              </div>
              <div>
                <label htmlFor="rf-owner" className="label">{isProject ? 'Project manager' : 'Owner'} <span className="text-critical">*</span></label>
                <input id="rf-owner" {...register('owner')} list="rf-owner-list" className="field" placeholder="Name or team" aria-invalid={Boolean(errors.owner)} autoComplete="off" />
                <datalist id="rf-owner-list">{ownerSuggestions.map((item) => <option key={item} value={item} />)}</datalist>
                {errors.owner && <p className="mt-1 text-label font-medium text-critical" role="alert">{errors.owner.message}</p>}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="rf-date" className="label">{isProject ? 'Target completion' : config?.dateLabel ?? (isEdit ? 'Date' : 'Due date')} <span className="text-critical">*</span></label>
                <input id="rf-date" type="date" {...register('date')} className="field" aria-invalid={Boolean(errors.date)} />
                {errors.date && <p className="mt-1 text-label font-medium text-critical" role="alert">{errors.date.message}</p>}
              </div>
              {!isProject && (
                <div>
                  <label htmlFor="rf-priority" className="label">Priority</label>
                  <select id="rf-priority" {...register('priority')} className="field">
                    {['Low', 'Medium', 'High', 'Critical'].map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </div>
              )}
              {isProject && (
                <div>
                  <label htmlFor="rf-location" className="label">Site location</label>
                  <input id="rf-location" {...register('location')} className="field" placeholder="e.g. Koyambedu, Chennai" />
                </div>
              )}
            </div>

            {!isProject && policy.location && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="rf-location" className="label">Location on site</label>
                  <input id="rf-location" {...register('location')} className="field" placeholder="e.g. Zone B laydown area" aria-invalid={Boolean(errors.location)} />
                  {errors.location && <p className="mt-1 text-label font-medium text-critical" role="alert">{errors.location.message}</p>}
                </div>
                <div>
                  <label htmlFor="rf-trade" className="label">Trade</label>
                  <input id="rf-trade" {...register('trade')} className="field" placeholder="e.g. Civil, MEP, Lifting" aria-invalid={Boolean(errors.trade)} />
                  {errors.trade && <p className="mt-1 text-label font-medium text-critical" role="alert">{errors.trade.message}</p>}
                </div>
              </div>
            )}

            {metaFields.length > 0 && (
              <fieldset className="rounded-md bg-surface-2 p-4">
                <legend className="px-1.5 text-label font-semibold text-ink-2">{recordTypeLabel(type)} details</legend>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {metaFields.map((field) => {
                    const fieldError = (errors.meta as Record<string, { message?: string }> | undefined)?.[field.key]?.message
                    const id = `rf-meta-${field.key}`
                    return (
                      <div key={field.key} className={cn(field.wide && 'sm:col-span-2')}>
                        <label htmlFor={id} className="label">{field.label} {field.required && <span className="text-critical">*</span>}</label>
                        {field.type === 'select' ? (
                          <select id={id} {...register(`meta.${field.key}`)} className="field">
                            <option value="">Not specified</option>
                            {field.options?.map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                        ) : field.type === 'textarea' ? (
                          <textarea id={id} rows={3} {...register(`meta.${field.key}`)} className="field" placeholder={field.placeholder} />
                        ) : (
                          <input id={id} type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'} {...register(`meta.${field.key}`)} className="field" placeholder={field.placeholder} aria-invalid={Boolean(fieldError)} />
                        )}
                        {fieldError && <p className="mt-1 text-label font-medium text-critical" role="alert">{fieldError}</p>}
                      </div>
                    )
                  })}
                </div>
              </fieldset>
            )}

            <div>
              <label htmlFor="rf-description" className="label">Description</label>
              <textarea id="rf-description" rows={3} {...register('description')} className="field" placeholder={isProject ? 'Scope, packages and key interfaces.' : 'What happened, what is required, and any immediate controls.'} aria-invalid={Boolean(errors.description)} />
              {errors.description && <p className="mt-1 text-label font-medium text-critical" role="alert">{errors.description.message}</p>}
            </div>

            {isEdit && (
              <p className="text-label text-ink-3">The status changes only through workflow steps. Open the record and use <span className="font-semibold text-ink-2">Workflow</span> to move it on.</p>
            )}
          </DialogBody>

          <DialogFooter>
            <div className="mr-auto hidden min-w-0 text-meta text-ink-3 sm:block">
              {watchedName?.trim() ? <span className="truncate">Saving “{watchedName.trim()}”, {watchedPriority} priority</span> : 'Fields marked * are required'}
            </div>
            <Button variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" variant="primary" loading={isSubmitting} disabled={readOnlyScope && !isEdit} icon={<Save size={14} />}>
              {isEdit ? 'Save changes' : isProject ? 'Create project' : 'Create record'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
