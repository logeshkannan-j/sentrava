import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useApp } from '../lib/app-context'
import { getSettings, updateSettings } from '../lib/api'
import type { OrgSettings } from '../lib/types'
import { cn } from '../lib/utils'
import { Button, PageHeader } from '../components/ui/primitives'
import { FieldError, Switch } from '../components/ui/controls'
import { InlineAlert, ErrorState, Skeleton } from '../components/ui/states'
import { useToast } from '../components/ui/toast'
import { ScanAddressSettings } from '../components/idcards/ScanAddressSettings'

const ADMIN_ROLES = ['org_admin', 'project_admin']

/**
 * Settings the server keeps but nothing in the app reads yet. Only the organization name and the time zone are used
 * (on permit documents, ID cards and the card check page), so only those two have a control: a setting that changes
 * nothing is not shown. The saved values of the rest are sent back unchanged with every save.
 *
 * The first nine have their control written below: take a name out of this list on the day the app starts using
 * that setting and its field appears. The last five (screen lock time, two-step sign-in, single sign-on and the
 * weekly digest) have no control at all.
 */
const NOT_USED_YET: ReadonlySet<keyof OrgSettings> = new Set<keyof OrgSettings>([
  'orgShort', 'orgTagline', 'region', 'language', 'dateFormat', 'currency', 'retentionYears', 'aiLanguage', 'criticalAlerts',
  'sessionTimeout', 'mfaRequired', 'ssoEnabled', 'ssoProvider', 'weeklyDigest',
])

const shows = (...keys: Array<keyof OrgSettings>) => keys.some((key) => !NOT_USED_YET.has(key))

const TIME_ZONES = [
  { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST, UTC+5:30)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST, UTC+4)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (SGT, UTC+8)' },
  { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
]

function TextField({ id, label, value, onChange, disabled, hint, error, placeholder, type = 'text', min, max, maxLength, className }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  hint?: string
  error?: string
  placeholder?: string
  type?: string
  min?: number
  max?: number
  maxLength?: number
  className?: string
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        min={min}
        max={max}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="field"
      />
      {hint && !error && <p id={`${id}-hint`} className="mt-1.5 text-meta leading-snug text-ink-3">{hint}</p>}
      <FieldError message={error} />
    </div>
  )
}

function SelectField({ id, label, value, onChange, disabled, options, className }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  options: Array<{ value: string; label: string }>
  className?: string
}) {
  // A saved value that is not in the list stays selectable, so opening the page never changes it.
  const list = options.some((option) => option.value === value) ? options : [{ value, label: value }, ...options]
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="field">
        {list.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  )
}

/** One settings group: its name, then its fields. */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="px-4 pb-5 pt-4 sm:px-5">
      <h2 id={id} className="text-lead font-semibold leading-snug text-ink">{title}</h2>
      <div className="mt-3 grid max-w-[46rem] gap-4 sm:grid-cols-2">{children}</div>
    </section>
  )
}

export function OrgSettingsPage() {
  const { context, projectId } = useApp()
  const toast = useToast()
  const queryClient = useQueryClient()
  const canEdit = ADMIN_ROLES.includes(context?.role ?? 'worker')

  const settingsQuery = useQuery({ queryKey: ['settings', projectId], queryFn: ({ signal }) => getSettings(signal) })
  const saved = settingsQuery.data?.settings
  // Only what the person has changed is kept here; everything else comes from the server as it is.
  const [edits, setEdits] = useState<Partial<OrgSettings>>({})
  const [nameError, setNameError] = useState<string | undefined>()

  const saveMutation = useMutation({
    mutationFn: (next: OrgSettings) => updateSettings(next),
    onSuccess: (response) => {
      queryClient.setQueryData(['settings', projectId], response)
      void queryClient.invalidateQueries({ queryKey: ['settings'] })
      setEdits({})
      toast.success('Settings saved')
    },
    onError: (error) => toast.error('Settings not saved', (error as Error).message),
  })

  if (settingsQuery.isError) {
    return (
      <div className="space-y-6">
        <PageHeader title="Organization settings" />
        <ErrorState message={(settingsQuery.error as Error)?.message ?? 'Settings could not be loaded.'} onRetry={() => { void settingsQuery.refetch() }} />
      </div>
    )
  }

  if (!saved) {
    return (
      <div className="space-y-6">
        <PageHeader title="Organization settings" />
        <div className="surface space-y-4 p-5">
          <Skeleton className="h-5 w-48" />
          <div className="grid max-w-[46rem] gap-4 sm:grid-cols-2">{Array.from({ length: 2 }).map((_, index) => <div key={index} className="space-y-2"><Skeleton className="h-3 w-28" /><Skeleton className="h-10 w-full" /></div>)}</div>
        </div>
      </div>
    )
  }

  const form: OrgSettings = { ...saved, ...edits }
  const dirty = (Object.keys(edits) as Array<keyof OrgSettings>).some((key) => edits[key] !== saved[key])
  const locked = !canEdit || saveMutation.isPending

  const update = <K extends keyof OrgSettings>(key: K, value: OrgSettings[K]) => {
    setEdits((current) => ({ ...current, [key]: value }))
    if (key === 'orgName') setNameError(undefined)
  }

  const reset = () => { setEdits({}); setNameError(undefined) }

  const save = () => {
    if (!canEdit || !dirty) return
    // Settings without a control go back exactly as the server sent them.
    const next: OrgSettings = { ...form, orgName: form.orgName.trim() }
    if (shows('orgShort')) next.orgShort = form.orgShort.trim().slice(0, 6).toUpperCase() || saved.orgShort
    if (shows('orgTagline')) next.orgTagline = form.orgTagline.trim()
    if (shows('retentionYears')) next.retentionYears = Math.max(1, Math.min(20, Math.round(Number(form.retentionYears) || 7)))
    if (next.orgName.length < 2) { setNameError('Enter the organization’s name, at least 2 characters.'); return }
    saveMutation.mutate(next)
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Organization settings" />

      {!canEdit && <InlineAlert tone="info">Only an organization admin or a project admin can change these settings.</InlineAlert>}

      <form className="surface divide-y divide-line-soft" aria-label="Organization settings" noValidate onSubmit={(event) => { event.preventDefault(); save() }}>
        {shows('orgName', 'orgShort', 'orgTagline', 'region', 'timezone') && (
          <Section id="settings-profile" title="Organization profile">
            {shows('orgName') && <TextField id="orgName" label="Organization name" value={form.orgName} disabled={locked} onChange={(value) => update('orgName', value)} error={nameError} className="sm:col-span-2" />}
            {shows('orgShort') && <TextField id="orgShort" label="Short code" value={form.orgShort} disabled={locked} onChange={(value) => update('orgShort', value.toUpperCase())} maxLength={6} hint="Up to 6 letters." />}
            {shows('orgTagline') && <TextField id="orgTagline" label="Tagline" value={form.orgTagline} disabled={locked} onChange={(value) => update('orgTagline', value)} />}
            {shows('region') && <SelectField id="region" label="Region" value={form.region} disabled={locked} onChange={(value) => update('region', value)} options={[{ value: 'India', label: 'India' }, { value: 'GCC', label: 'GCC / Middle East' }, { value: 'SEA', label: 'Southeast Asia' }, { value: 'UK', label: 'United Kingdom' }, { value: 'EU', label: 'European Union' }]} />}
            {shows('timezone') && <SelectField id="timezone" label="Time zone" value={form.timezone} disabled={locked} onChange={(value) => update('timezone', value)} options={TIME_ZONES} />}
          </Section>
        )}

        {shows('language', 'dateFormat', 'currency', 'retentionYears') && (
          <Section id="settings-regional" title="Regional formats and records">
            {shows('language') && <SelectField id="language" label="Language" value={form.language} disabled={locked} onChange={(value) => update('language', value)} options={[{ value: 'en', label: 'English' }, { value: 'ta', label: 'தமிழ் (Tamil)' }, { value: 'hi', label: 'हिन्दी (Hindi)' }]} />}
            {shows('dateFormat') && <SelectField id="dateFormat" label="Date format" value={form.dateFormat} disabled={locked} onChange={(value) => update('dateFormat', value)} options={[{ value: 'DD MMM YYYY', label: '16 Dec 2026' }, { value: 'DD/MM/YYYY', label: '16/12/2026' }, { value: 'YYYY-MM-DD', label: '2026-12-16' }]} />}
            {shows('currency') && <SelectField id="currency" label="Currency" value={form.currency} disabled={locked} onChange={(value) => update('currency', value)} options={[{ value: 'INR', label: 'INR, Indian rupee (₹)' }, { value: 'AED', label: 'AED, UAE dirham' }, { value: 'USD', label: 'USD, US dollar' }, { value: 'GBP', label: 'GBP, pound sterling' }]} />}
            {shows('retentionYears') && <TextField id="retentionYears" label="Keep records for (years)" type="number" min={1} max={20} value={String(form.retentionYears)} disabled={locked} onChange={(value) => update('retentionYears', Number(value) || 0)} />}
          </Section>
        )}

        {shows('aiLanguage', 'criticalAlerts') && (
          <Section id="settings-biggie" title="Biggie and alerts">
            {shows('aiLanguage') && <SelectField id="aiLanguage" label="Biggie’s language" value={form.aiLanguage} disabled={locked} onChange={(value) => update('aiLanguage', value)} options={[{ value: 'auto', label: 'Same as each message' }, { value: 'en', label: 'English' }, { value: 'ta', label: 'தமிழ் (Tamil)' }, { value: 'tanglish', label: 'Tanglish' }]} />}
            {shows('criticalAlerts') && (
              <div className="flex min-h-10 items-center justify-between gap-4 sm:col-span-2">
                <label htmlFor="criticalAlerts" className="cursor-pointer text-ui font-semibold text-ink">Put critical alerts first</label>
                <Switch id="criticalAlerts" checked={form.criticalAlerts} onCheckedChange={(value) => update('criticalAlerts', value)} disabled={locked} />
              </div>
            )}
          </Section>
        )}

        {/* The one save for everything above. While there are unsaved changes it stays in view: on a phone it rests on
            the bottom bar (3.75rem and its hairline, plus the safe area). */}
        {canEdit && (
          <div className={cn(
            'flex items-center justify-end gap-2 rounded-b-[inherit] bg-surface px-4 py-3 sm:px-5',
            dirty && 'sticky bottom-[calc(3.75rem+1px+env(safe-area-inset-bottom))] z-20 lg:bottom-0',
          )}>
            {dirty && <Button variant="ghost" className="max-sm:flex-1" onClick={reset} disabled={saveMutation.isPending}>Reset</Button>}
            <Button type="submit" variant="primary" className="max-sm:flex-1" loading={saveMutation.isPending} disabled={!dirty}>Save changes</Button>
          </div>
        )}
      </form>

      {/* Saved with its own button, so it sits apart from the settings above. */}
      <ScanAddressSettings />

      <details className="group surface overflow-hidden">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 -outline-offset-2 transition-colors hover:bg-surface-2 sm:px-5 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 text-ui font-semibold text-ink-2 group-hover:text-ink group-open:text-ink">For your IT person</span>
          <ChevronDown size={16} className="shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="max-w-[75ch] space-y-3 border-t border-line-soft px-4 py-4 text-label leading-relaxed text-ink-2 sm:px-5">
          <p>The organization name and the time zone are printed on permit documents and ID cards. The other saved settings (short code, tagline, region, language, date format, currency, record retention, screen lock time, two-step sign-in, single sign-on, Biggie’s language, the weekly digest and critical alerts) are kept on the server but nothing uses them yet, so they have no control here. Saving does not change them.</p>
          <p>Whether people must sign in is set on the server with <span className="font-semibold text-ink">SENTRAVA_AUTH_REQUIRED</span>.</p>
          <p>Biggie answers from live records and a checked safety knowledge base with his built-in engine, at no cost. To let a language model word the same checked answer, set <span className="font-semibold text-ink">DEEPSEEK_API_KEY</span>, or <span className="font-semibold text-ink">SENTRAVA_AI_BASE_URL</span> and <span className="font-semibold text-ink">SENTRAVA_AI_MODEL</span> for any compatible model server, on the server. Keys never reach the browser, and a reply that cannot be checked against the records is replaced by the built-in answer.</p>
          <p>The SANTRA name, logo and founder credit are part of the product and can’t be changed here.</p>
        </div>
      </details>
    </div>
  )
}
