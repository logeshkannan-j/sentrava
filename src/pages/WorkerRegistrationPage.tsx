import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, ChevronDown, Trash2, UserPlus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Controller, useForm, type Control, type FieldPath } from 'react-hook-form'
import { z } from 'zod'
import { useApp } from '../lib/app-context'
import { createRecord, getRecords, transitionRecord } from '../lib/api'
import { useMediaQuery } from '../lib/hooks'
import { uploadPhoto } from '../lib/id-cards'
import { maskId } from '../lib/record-display'
import type { RecordRow } from '../lib/types'
import { cn, formatDate, formatDateTime, formatTime, generateCode, shortPlace, statusTone, todayISO } from '../lib/utils'
import { IdCardBack, IdCardFront, type IdCardData } from '../components/brand/IdCard'
import { WorkerPortrait } from '../components/brand/WorkerPortrait'
import { PhotoField } from '../components/idcards/PersonPhoto'
import { Checkbox, FieldError } from '../components/ui/controls'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/menu'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { InlineAlert } from '../components/ui/states'
import { DetailGrid, SegmentedControl } from '../components/ui/tabs'
import { useToast } from '../components/ui/toast'
import { CodeTag, ProjectScopeNotice } from '../components/workforce/list'

const DRAFT_KEY = 'sentrava.workerDraft.v2'
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'] as const
const GENDERS = ['Male', 'Female', 'Other'] as const
const EMPLOYMENT_TYPES = ['In-house', 'Contractor'] as const
const SHIFTS = ['Day', 'Night'] as const
const SKILL_LEVELS = ['Helper', 'Semi-skilled', 'Skilled', 'Supervisor'] as const
const TRADES = ['Mason', 'Steel fixer', 'Carpenter', 'Electrician', 'Plumber', 'Welder', 'Fitter', 'Scaffolder', 'Rigger', 'Plant operator', 'Helper', 'Safety steward', 'Supervisor', 'Surveyor', 'Other']
const ID_TYPES = ['Aadhaar', 'PAN', 'Voter ID', 'Driving Licence', 'Passport'] as const
const LANGUAGES = ['Tamil', 'English', 'Hindi', 'Telugu', 'Malayalam', 'Tanglish'] as const
const VENUES = ['Site induction hall', 'North Gate training room', 'Project office board room', 'Online (video)'] as const

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date')

function ageOn(dob: string, reference = todayISO()): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return 0
  const birth = new Date(`${dob}T00:00:00`)
  const today = new Date(`${reference}T00:00:00`)
  let age = today.getFullYear() - birth.getFullYear()
  const monthDelta = today.getMonth() - birth.getMonth()
  if (monthDelta < 0 || (monthDelta === 0 && today.getDate() < birth.getDate())) age -= 1
  return age
}

const schema = z.object({
  // 1, Personal details
  fullName: z.string().trim().min(3, 'Enter the full name as printed on the government ID').max(90, 'The name is too long').regex(/^[\p{L}][\p{L}\s.'-]*$/u, 'Use letters, spaces, dots, apostrophes and hyphens only'),
  phone: z.string().trim().regex(/^[0-9+\s-]{10,16}$/, 'Enter a phone number of 10 to 15 digits'),
  dateOfBirth: dateString.refine((value) => ageOn(value) >= 18, 'The worker must be at least 18 years old').refine((value) => ageOn(value) <= 75, 'Check the date of birth: the age looks wrong'),
  bloodGroup: z.enum(BLOOD_GROUPS, 'Choose the blood group'),
  gender: z.enum(GENDERS, 'Choose the gender'),
  emergencyContact: z.string().trim().min(6, 'Enter a name, the relationship and a phone number').max(120, 'Keep this under 120 characters'),
  photoDataUrl: z.string().default(''),
  // 2, Contractor and trade
  contractor: z.string().trim().min(2, 'Enter the company name').max(90, 'The company name is too long'),
  employmentType: z.enum(EMPLOYMENT_TYPES, 'Choose in-house or contractor'),
  shift: z.enum(SHIFTS, 'Choose the shift'),
  trade: z.string().trim().min(2, 'Choose or enter the trade').max(60, 'The trade is too long'),
  skillLevel: z.enum(SKILL_LEVELS),
  joiningDate: dateString,
  // 3, Government ID
  idType: z.enum(ID_TYPES),
  idNumber: z.string().trim().min(4, 'Enter the ID number').max(24, 'The ID number is too long').regex(/^[A-Za-z0-9\s-]+$/, 'Use letters and numbers only'),
  idValidUntil: dateString.refine((value) => value >= todayISO(), 'This date has passed'),
  nationality: z.string().trim().min(2, 'Enter the nationality').max(40, 'The nationality is too long'),
  // 4, Documents
  docOriginal: z.boolean().refine((value) => value, 'Check the original ID first'),
  docCopy: z.boolean().refine((value) => value, 'Collect a readable copy first'),
  docAddress: z.boolean(),
  docPolice: z.boolean(),
  docMedical: z.boolean().refine((value) => value, 'A valid medical fitness certificate is needed for site work'),
  docNotes: z.string().trim().max(300, 'Keep notes under 300 characters').default(''),
  // 5, Eligibility
  eligAge: z.boolean().refine((value) => value, 'Confirm the worker is 18 or older'),
  eligMedical: z.boolean().refine((value) => value, 'Confirm the worker is fit for this trade'),
  eligRightToWork: z.boolean().refine((value) => value, 'Confirm the documents are valid'),
  eligNoDuplicate: z.boolean().refine((value) => value, 'Confirm the worker is not registered already'),
  eligConsent: z.boolean().refine((value) => value, 'The worker’s consent is needed to register'),
  // 6, Induction plan
  inductionDate: dateString.refine((value) => value >= todayISO(), 'This date has passed'),
  inductionTime: z.string().trim().min(1, 'Choose a start time'),
  inductionTrainer: z.string().trim().min(3, 'Enter the trainer’s name').max(80, 'The trainer’s name is too long'),
  inductionVenue: z.enum(VENUES),
  inductionLanguage: z.enum(LANGUAGES),
  // 7, Briefing and PPE
  inductionCompletedOn: dateString.refine((value) => value <= todayISO(), 'This date is in the future').refine((value) => value >= '2000-01-01', 'Choose a date'),
  briefingAcknowledged: z.boolean().refine((value) => value, 'Confirm the safety briefing was given'),
  ppeIssued: z.boolean().refine((value) => value, 'Confirm the PPE was issued and signed for'),
  inductionRemarks: z.string().trim().max(300, 'Keep remarks under 300 characters').default(''),
  // 8, Review and submit
  declaration: z.boolean().refine((value) => value, 'Tick this to submit'),
})

type FormInput = z.input<typeof schema>
type FormOutput = z.output<typeof schema>
type CheckName = 'docOriginal' | 'docCopy' | 'docAddress' | 'docPolice' | 'docMedical' | 'eligAge' | 'eligMedical' | 'eligRightToWork' | 'eligNoDuplicate' | 'eligConsent' | 'briefingAcknowledged' | 'ppeIssued' | 'declaration'

const emptyDefaults: FormInput = {
  fullName: '', phone: '', dateOfBirth: '', bloodGroup: '' as FormInput['bloodGroup'], gender: '' as FormInput['gender'], emergencyContact: '', photoDataUrl: '',
  contractor: '', employmentType: 'Contractor', shift: 'Day', trade: '', skillLevel: 'Skilled', joiningDate: todayISO(),
  idType: 'Aadhaar', idNumber: '', idValidUntil: '', nationality: 'Indian',
  docOriginal: false, docCopy: false, docAddress: false, docPolice: false, docMedical: false, docNotes: '',
  eligAge: false, eligMedical: false, eligRightToWork: false, eligNoDuplicate: false, eligConsent: false,
  inductionDate: '', inductionTime: '09:00', inductionTrainer: '', inductionVenue: 'Site induction hall', inductionLanguage: 'Tamil',
  inductionCompletedOn: todayISO(), briefingAcknowledged: false, ppeIssued: false, inductionRemarks: '',
  declaration: false,
}

const steps = [
  { id: 1, title: 'Personal details' },
  { id: 2, title: 'Contractor and trade' },
  { id: 3, title: 'Government ID' },
  { id: 4, title: 'Documents' },
  { id: 5, title: 'Eligibility' },
  { id: 6, title: 'Induction plan' },
  { id: 7, title: 'Briefing and PPE' },
  { id: 8, title: 'Review and submit' },
] as const
const LAST_STEP = steps.length

const STEP_FIELDS: Record<number, FieldPath<FormInput>[]> = {
  1: ['fullName', 'phone', 'dateOfBirth', 'bloodGroup', 'gender', 'emergencyContact'],
  2: ['contractor', 'employmentType', 'shift', 'trade', 'skillLevel', 'joiningDate'],
  3: ['idType', 'idNumber', 'idValidUntil', 'nationality'],
  4: ['docOriginal', 'docCopy', 'docMedical', 'docNotes'],
  5: ['eligAge', 'eligMedical', 'eligRightToWork', 'eligNoDuplicate', 'eligConsent'],
  6: ['inductionDate', 'inductionTime', 'inductionTrainer', 'inductionVenue', 'inductionLanguage'],
  7: ['inductionCompletedOn', 'briefingAcknowledged', 'ppeIssued', 'inductionRemarks'],
  8: ['declaration'],
}

function loadDraft(): Partial<FormInput> | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const entries = Object.entries(parsed).filter(([key]) => key in emptyDefaults)
    return Object.fromEntries(entries) as Partial<FormInput>
  } catch { return null }
}

/** The furthest step the draft got to, so a draft is continued where it was left. */
function loadReachedStep(): number {
  try {
    const stored = Number(window.localStorage.getItem(`${DRAFT_KEY}.step`))
    return Number.isInteger(stored) && stored >= 1 && stored <= LAST_STEP ? stored : 1
  } catch { return 1 }
}

function clearStoredDraft() {
  try {
    window.localStorage.removeItem(DRAFT_KEY)
    window.localStorage.removeItem(`${DRAFT_KEY}.savedAt`)
    window.localStorage.removeItem(`${DRAFT_KEY}.step`)
  } catch { /* storage unavailable */ }
}

/** A form with nothing typed into it is not a draft. */
function isUntouched(values: Record<string, unknown>): boolean {
  return (Object.keys(emptyDefaults) as Array<keyof FormInput>).every((key) => (values[key] ?? emptyDefaults[key]) === emptyDefaults[key])
}

function buildMeta(values: FormOutput): Record<string, unknown> {
  return {
    bloodGroup: values.bloodGroup,
    gender: values.gender,
    employmentType: values.employmentType,
    shift: values.shift,
    phone: values.phone,
    emergencyContact: values.emergencyContact,
    dateOfBirth: values.dateOfBirth,
    nationality: values.nationality,
    idType: values.idType,
    idNumber: values.idNumber,
    validUntil: values.idValidUntil,
    skillLevel: values.skillLevel,
    joiningDate: values.joiningDate,
    documents: { idOriginalChecked: values.docOriginal, idCopyCollected: values.docCopy, addressProof: values.docAddress, policeVerification: values.docPolice, medicalFitness: values.docMedical, notes: values.docNotes },
    eligibility: { ageConfirmed: values.eligAge, medicalConfirmed: values.eligMedical, rightToWorkConfirmed: values.eligRightToWork, noDuplicateConfirmed: values.eligNoDuplicate, consentRecorded: values.eligConsent },
    induction: {
      scheduledDate: values.inductionDate, scheduledTime: values.inductionTime, trainer: values.inductionTrainer, venue: values.inductionVenue, language: values.inductionLanguage,
      completedOn: values.inductionCompletedOn, briefingAcknowledged: values.briefingAcknowledged, ppeIssued: values.ppeIssued, remarks: values.inductionRemarks,
    },
    registration: { source: '8-step worker onboarding', submittedAt: new Date().toISOString() },
  }
}

/** When the draft was last saved: the time if that was today, the date and time for an older draft. */
function savedLabel(savedAt: number): string {
  const iso = new Date(savedAt).toISOString()
  const today = new Date(savedAt).toDateString() === new Date().toDateString()
  return today ? formatTime(iso) : formatDateTime(iso)
}

type StepState = 'done' | 'current' | 'todo'

/** The mark of a step, in the app's sign code: a green square with a tick when done, a blue disc for the step you are on, a grey ring for a step still to come. */
function StepMark({ state, number }: { state: StepState; number: number }) {
  if (state === 'done') {
    return <span className="grid size-6 shrink-0 place-items-center rounded-sm bg-success text-on-success" aria-hidden="true"><Check size={14} strokeWidth={3} /></span>
  }
  return (
    <span className={cn('tabular grid size-6 shrink-0 place-items-center rounded-full text-meta font-bold leading-none', state === 'current' ? 'bg-action text-on-action' : 'border-[1.5px] border-line-strong text-ink-3')} aria-hidden="true">{number}</span>
  )
}

/** A label, the field, and what is wrong with it. Every field is needed unless its label says "optional". */
function Field({ id, label, aside, error, className, children }: { id: string; label: string; aside?: ReactNode; error?: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{label}{aside && <span className="ml-auto font-medium text-ink-3">{aside}</span>}</label>
      {children}
      <FieldError message={error} />
    </div>
  )
}

/** One line of a checklist. The whole line is the touch target, and its error sits under it. */
function CheckField({ control, name, label, hint, optional }: { control: Control<FormInput, unknown, FormOutput>; name: CheckName; label: string; hint?: string; optional?: boolean }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <label className="flex min-h-12 cursor-pointer items-start gap-3 py-3">
          <Checkbox ref={field.ref} checked={Boolean(field.value)} onCheckedChange={(value) => field.onChange(value === true)} onBlur={field.onBlur} aria-invalid={fieldState.invalid || undefined} className="mt-0.5" />
          <span className="min-w-0 flex-1">
            <span className="block text-ui font-medium leading-snug text-ink">{label}{optional && <span className="font-normal text-ink-3"> (optional)</span>}</span>
            {hint && <span className="mt-0.5 block text-label leading-snug text-ink-3">{hint}</span>}
            {fieldState.error?.message && <span className="mt-1 block text-label font-medium leading-snug text-critical" role="alert">{fieldState.error.message}</span>}
          </span>
        </label>
      )}
    />
  )
}

/** The card as it will print, on a pale backdrop, with a switch between its two faces. */
function CardPreview({ data }: { data: IdCardData }) {
  const [face, setFace] = useState<'front' | 'back'>('front')
  return (
    <div className="rounded-2xl bg-surface-2 px-4 py-4 sm:px-6 sm:py-5">
      <div className="mx-auto max-w-[520px]">
        <SegmentedControl className="mb-3" options={[{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }]} value={face} onChange={setFace} />
        {face === 'front' ? <IdCardFront data={data} /> : <IdCardBack data={data} />}
      </div>
    </div>
  )
}

interface SubmittedInfo { code: string; record: RecordRow; values: FormOutput }

export function WorkerRegistrationPage() {
  const { projectId, projects, setProjectId, openRecord } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const wide = useMediaQuery('(min-width: 640px)')
  const activeProject = projects.find((project) => project.id === projectId)
  const readOnlyScope = projectId === 'all'
  const [draft] = useState<Partial<FormInput> | null>(() => loadDraft())
  const [draftInfo, setDraftInfo] = useState<{ savedAt: number } | null>(() => {
    try { const raw = window.localStorage.getItem(`${DRAFT_KEY}.savedAt`); return draft && raw ? { savedAt: Number(raw) } : null } catch { return null }
  })
  // A draft found when the page opened: say so once, so a filled-in form is no surprise.
  const [restoredAt, setRestoredAt] = useState<number | null>(() => draftInfo?.savedAt ?? null)
  const [workerCode, setWorkerCode] = useState<string>(() => generateCode('WRK'))
  const [maxStep, setMaxStep] = useState(() => (draftInfo ? loadReachedStep() : 1))
  const [step, setStep] = useState(maxStep)
  const [submitted, setSubmitted] = useState<SubmittedInfo | null>(null)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [createdDraft, setCreatedDraft] = useState<{ id: string; code: string; version: number } | null>(null)
  const panelTop = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const defaults = useMemo<FormInput>(() => ({ ...emptyDefaults, ...(draft ?? {}), joiningDate: (draft?.joiningDate as string) || todayISO(), photoDataUrl: (draft?.photoDataUrl as string) || '' }), [draft])

  const { register, control, watch, setValue, trigger, getValues, getFieldState, reset, formState: { errors } } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
    mode: 'onTouched',
  })
  const values = watch()

  // The draft is kept in this browser from the first thing typed until the worker is submitted.
  useEffect(() => {
    if (submitted) return
    const subscription = watch((latest) => {
      if (isUntouched(latest as Record<string, unknown>)) {
        clearStoredDraft()
        setDraftInfo(null)
        return
      }
      try {
        const savedAt = Date.now()
        window.localStorage.setItem(DRAFT_KEY, JSON.stringify(latest))
        window.localStorage.setItem(`${DRAFT_KEY}.savedAt`, String(savedAt))
        setDraftInfo({ savedAt })
      } catch { /* storage full or unavailable */ }
    })
    return () => subscription.unsubscribe()
  }, [watch, submitted])

  const hasDraft = draftInfo !== null
  useEffect(() => {
    if (!hasDraft) return
    try { window.localStorage.setItem(`${DRAFT_KEY}.step`, String(maxStep)) } catch { /* storage unavailable */ }
  }, [maxStep, hasDraft])

  // Contractors already on record, as suggestions: the names on the contractor register and on other workers.
  const contractorsQuery = useQuery({
    queryKey: ['records', projectId, 'registration', 'contractors'],
    queryFn: ({ signal }) => getRecords({ types: ['contractor', 'worker'], limit: 100 }, signal),
    enabled: !readOnlyScope,
    staleTime: 5 * 60_000,
  })
  const contractorNames = useMemo(() => {
    const names = new Set<string>()
    for (const record of contractorsQuery.data?.records ?? []) {
      const name = (record.type === 'contractor' ? record.name : record.owner)?.trim()
      if (name) names.add(name)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [contractorsQuery.data])

  const photo = typeof values.photoDataUrl === 'string' ? values.photoDataUrl : ''
  const fullName = ((values.fullName as string) || '').trim()
  const age = ageOn(typeof values.dateOfBirth === 'string' ? values.dateOfBirth : '')
  const projectName = readOnlyScope ? 'No project chosen' : activeProject?.name ?? 'Project'

  const cardData: IdCardData = useMemo(() => ({
    name: (values.fullName || '').trim() || 'Worker name',
    code: workerCode,
    role: (values.trade || '').trim() || 'Trade',
    contractor: (values.contractor || '').trim() || 'Contractor',
    project: projectName,
    site: shortPlace(activeProject?.location),
    bloodGroup: values.bloodGroup || undefined,
    validUntil: values.idValidUntil || undefined,
    issued: todayISO(),
    idNumber: values.idNumber || undefined,
    phone: values.phone || undefined,
    emergency: values.emergencyContact || undefined,
    photoUrl: photo || undefined,
    status: 'Draft',
  }), [values.fullName, values.trade, values.contractor, values.bloodGroup, values.idValidUntil, values.idNumber, values.phone, values.emergencyContact, workerCode, photo, projectName, activeProject?.location])

  const goToStep = (target: number) => {
    setStep(target)
    setSubmitError(null)
    window.setTimeout(() => {
      const panel = panelTop.current
      // Show the new step from its top when the top of the panel has scrolled out of sight.
      if (panel && panel.getBoundingClientRect().top < 64) {
        const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
        panel.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' })
      }
      heading.current?.focus({ preventScroll: true })
    }, 40)
  }

  // Once a step has been refused, its fields check themselves again as they are corrected.
  const markTouched = (fields: FieldPath<FormInput>[]) => {
    for (const field of fields) setValue(field, getValues(field) as never, { shouldTouch: true })
  }

  const next = async () => {
    const valid = await trigger(STEP_FIELDS[step], { shouldFocus: true })
    if (!valid) { markTouched(STEP_FIELDS[step]); return }
    const target = Math.min(LAST_STEP, step + 1)
    setMaxStep((reached) => Math.max(reached, target))
    goToStep(target)
  }

  const back = () => goToStep(Math.max(1, step - 1))

  const jumpTo = (target: number) => {
    if (target <= maxStep && target !== step) goToStep(target)
  }

  const startAgain = () => {
    reset({ ...emptyDefaults, joiningDate: todayISO(), inductionCompletedOn: todayISO() })
    clearStoredDraft()
    setWorkerCode(generateCode('WRK'))
    setCreatedDraft(null)
    setSubmitError(null)
    setDraftInfo(null)
    setRestoredAt(null)
    setMaxStep(1)
    goToStep(1)
  }

  const discardDraft = () => {
    setDiscardOpen(false)
    startAgain()
    toast.toast({ title: 'Draft discarded', variant: 'info' })
  }

  const submit = async () => {
    if (submitting) return
    const valid = await trigger(undefined, { shouldFocus: true })
    if (!valid) {
      markTouched(Object.values(STEP_FIELDS).flat())
      // Open the first step that still has something wrong in it.
      const firstInvalid = steps.find((entry) => STEP_FIELDS[entry.id].some((field) => getFieldState(field).invalid))?.id
      if (firstInvalid && firstInvalid !== step) {
        goToStep(firstInvalid)
        toast.toast({ title: `${steps[firstInvalid - 1].title} is not complete`, description: 'Fill in the fields marked in red, then submit again.', variant: 'warning' })
      }
      return
    }
    const parsed = schema.safeParse(getValues())
    if (!parsed.success) { setSubmitError(parsed.error.issues[0]?.message ?? 'Some details are not valid.'); return }
    const data = parsed.data
    const project = activeProject
    if (!project) { setSubmitError('Choose the project this worker is joining, then submit again.'); return }
    setSubmitting(true)
    setSubmitError(null)
    try {
      let draftRecord = createdDraft
      if (!draftRecord) {
        const created = await createRecord({
          module: 'Workforce',
          type: 'worker',
          name: data.fullName,
          code: workerCode,
          owner: data.contractor,
          status: 'Draft',
          date: data.joiningDate,
          trade: data.trade,
          location: project.location ?? project.name,
          description: `${data.skillLevel} ${data.trade} joining ${project.name} via ${data.contractor}. Registered through 8-step worker onboarding.`,
          priority: 'Medium',
          meta: { ...buildMeta(data), skillLevel: data.skillLevel },
        })
        draftRecord = { id: created.record.id, code: created.record.code, version: created.record.version }
        setCreatedDraft(draftRecord)
      }
      // The photo is stored on its own (not inside the worker record); saving it does not change the record version.
      if (data.photoDataUrl) {
        try {
          await uploadPhoto('worker', draftRecord.id, data.photoDataUrl, project.id)
        } catch (photoError) {
          toast.toast({ title: 'The photo was not saved', description: `${(photoError as Error).message} Add it from ID cards.`, variant: 'warning' })
        }
      }
      const response = await transitionRecord(draftRecord.id, {
        action: 'submit_for_verification',
        expectedVersion: draftRecord.version,
        evidence: { identity_checked: true, eligibility_reviewed: true },
      })
      clearStoredDraft()
      setSubmitted({ code: draftRecord.code, record: response.record, values: data })
      setDraftInfo(null)
      setRestoredAt(null)
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['records'] }),
        queryClient.invalidateQueries({ queryKey: ['gate'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['overview'] }),
        queryClient.invalidateQueries({ queryKey: ['audit'] }),
        queryClient.invalidateQueries({ queryKey: ['id-cards'] }),
        queryClient.invalidateQueries({ queryKey: ['photo-index'] }),
      ])
      window.setTimeout(() => window.scrollTo({ top: 0 }), 40)
    } catch (caught) {
      setSubmitError((caught as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const registerAnother = () => {
    setSubmitted(null)
    startAgain()
  }

  // ------------------------------------------------------------------ Submitted
  if (submitted) {
    return (
      <div className="space-y-6">
        <PageHeader title="Worker registration" />
        <section className="surface p-4 sm:p-6" aria-label="Worker submitted">
          <div className="flex flex-wrap items-start gap-4 sm:gap-5">
            <WorkerPortrait name={submitted.values.fullName} code={submitted.code} photoUrl={submitted.values.photoDataUrl || undefined} className="aspect-[4/5] w-[76px] shrink-0 border border-line" rounded="lg" />
            <div className="min-w-0 flex-1 basis-64">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <h2 className="break-words font-display text-h3 font-bold leading-tight text-ink">{submitted.values.fullName}</h2>
                <CodeTag>{submitted.code}</CodeTag>
                <Badge tone={statusTone(submitted.record.status)}>{submitted.record.status}</Badge>
              </div>
              <p className="mt-1.5 text-ui leading-relaxed text-ink-2">Registered. The worker now waits in ID cards, where another person checks the ID and accepts or rejects them.</p>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Button variant="primary" className="max-sm:h-12" icon={<UserPlus size={16} />} onClick={registerAnother}>Register another worker</Button>
                <Button variant="secondary" className="max-sm:h-12" onClick={() => openRecord({ id: submitted.record.id, type: 'worker', module: submitted.record.module })}>Open worker record</Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    )
  }

  // ------------------------------------------------------------------ The eight steps
  const current = steps[step - 1]
  const stateOf = (id: number): StepState => (id === step ? 'current' : id < maxStep ? 'done' : 'todo')
  const describe = (id: number) => `${steps[id - 1].title}${id === step ? ', this step' : id < maxStep ? ', done' : ''}`

  return (
    <div className="space-y-6">
      <PageHeader
        title="Worker registration"
        note={restoredAt ? `Continuing the draft saved ${formatDateTime(new Date(restoredAt).toISOString())}.` : undefined}
        actions={wide && draftInfo ? <Button variant="ghost" icon={<Trash2 size={15} />} onClick={() => setDiscardOpen(true)}>Discard draft</Button> : undefined}
      />

      {readOnlyScope && <ProjectScopeNotice title="Choose the project this worker is joining" projects={projects} onPick={setProjectId} limit={projects.length} />}

      {/* One panel: the steps down the side on a wide screen, the step you are on beside them */}
      <div ref={panelTop} className="surface scroll-mt-[4.5rem] overflow-hidden lg:grid lg:scroll-mt-7 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <nav className="hidden border-r border-line-soft lg:block" aria-label="Steps">
          <div className="p-3">
            <div className="px-2.5 pb-2 pt-1.5 text-label font-semibold text-ink-2">Step {step} of {LAST_STEP}</div>
            <ol className="space-y-0.5">
              {steps.map((entry) => {
                const state = stateOf(entry.id)
                const reachable = entry.id <= maxStep
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => jumpTo(entry.id)}
                      disabled={!reachable}
                      aria-current={state === 'current' ? 'step' : undefined}
                      aria-label={describe(entry.id)}
                      className={cn(
                        'flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-ui transition-colors',
                        state === 'current' ? 'bg-surface-2 font-semibold text-ink' : reachable ? 'font-medium text-ink-2 hover:bg-surface-2 hover:text-ink' : 'cursor-default font-medium text-ink-3',
                      )}
                    >
                      <StepMark state={state} number={entry.id} />
                      <span className="min-w-0 flex-1">{entry.title}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </div>
        </nav>

        <section className="min-w-0" aria-labelledby="registration-step">
          <header className="border-b border-line-soft px-4 pb-3.5 pt-3 sm:px-6 lg:py-4">
            <div className="flex items-center justify-between gap-3">
              <h2 ref={heading} id="registration-step" tabIndex={-1} className="min-w-0 font-display text-title font-bold leading-tight text-ink outline-none">{current.title}</h2>
              {/* Phones and tablets: where you are, and a way back to an earlier step */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={`Step ${step} of ${LAST_STEP}. Go to another step`} className="tabular -mr-2 inline-flex h-10 shrink-0 items-center gap-1 rounded-lg px-2 text-label font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink lg:hidden">
                    {step} of {LAST_STEP}
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[250px]">
                  {steps.map((entry) => (
                    <DropdownMenuItem key={entry.id} disabled={entry.id > maxStep} onSelect={() => jumpTo(entry.id)} aria-label={describe(entry.id)} className={cn(entry.id === step && 'font-semibold')}>
                      <StepMark state={stateOf(entry.id)} number={entry.id} />
                      {entry.title}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="mt-2 flex gap-1 lg:hidden" aria-hidden="true">
              {steps.map((entry) => {
                const state = stateOf(entry.id)
                return <span key={entry.id} className={cn('h-1 flex-1 rounded-full', state === 'current' ? 'bg-action' : state === 'done' ? 'bg-success' : 'bg-surface-3')} />
              })}
            </div>
          </header>

          <div className="p-4 sm:p-6">
            {/* 1, Personal details */}
            {step === 1 && (
              <div className="flex flex-col gap-5 sm:flex-row sm:gap-6">
                <PhotoField value={photo} onChange={(dataUrl) => setValue('photoDataUrl', dataUrl, { shouldDirty: true })} name={fullName || undefined} layout="column-from-sm" className="sm:w-36 sm:shrink-0 sm:self-start" />
                <div className="grid min-w-0 flex-1 grid-cols-1 content-start gap-4 sm:grid-cols-2">
                  <Field id="fullName" label="Full name, as on the government ID" error={errors.fullName?.message} className="sm:col-span-2">
                    <input id="fullName" {...register('fullName')} className="field" autoComplete="off" aria-invalid={Boolean(errors.fullName)} />
                  </Field>
                  <Field id="phone" label="Mobile number" error={errors.phone?.message}>
                    <input id="phone" type="tel" {...register('phone')} className="field" placeholder="+91 98400 12345" inputMode="tel" autoComplete="off" aria-invalid={Boolean(errors.phone)} />
                  </Field>
                  <Field id="dateOfBirth" label="Date of birth" aside={age > 0 ? `Age ${age}` : undefined} error={errors.dateOfBirth?.message}>
                    <input id="dateOfBirth" type="date" {...register('dateOfBirth')} className="field" max={todayISO()} aria-invalid={Boolean(errors.dateOfBirth)} />
                  </Field>
                  <Field id="bloodGroup" label="Blood group" error={errors.bloodGroup?.message}>
                    <select id="bloodGroup" {...register('bloodGroup')} className="field" aria-invalid={Boolean(errors.bloodGroup)}>
                      <option value="">Choose</option>
                      {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                    </select>
                  </Field>
                  <Field id="gender" label="Gender" error={errors.gender?.message}>
                    <select id="gender" {...register('gender')} className="field" aria-invalid={Boolean(errors.gender)}>
                      <option value="">Choose</option>
                      {GENDERS.map((gender) => <option key={gender} value={gender}>{gender}</option>)}
                    </select>
                  </Field>
                  <Field id="emergencyContact" label="Emergency contact" error={errors.emergencyContact?.message} className="sm:col-span-2">
                    <input id="emergencyContact" {...register('emergencyContact')} className="field" placeholder="Name, relationship, phone" autoComplete="off" aria-invalid={Boolean(errors.emergencyContact)} />
                  </Field>
                </div>
              </div>
            )}

            {/* 2, Contractor and trade */}
            {step === 2 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="contractor" label={values.employmentType === 'In-house' ? 'Company / employer' : 'Contractor company'} error={errors.contractor?.message} className="sm:col-span-2">
                  <input id="contractor" {...register('contractor')} className="field" list="contractor-suggestions" autoComplete="off" aria-invalid={Boolean(errors.contractor)} />
                  <datalist id="contractor-suggestions">{contractorNames.map((name) => <option key={name} value={name} />)}</datalist>
                </Field>
                <Field id="employmentType" label="Employment type" error={errors.employmentType?.message}>
                  <select id="employmentType" {...register('employmentType')} className="field" aria-invalid={Boolean(errors.employmentType)}>
                    {EMPLOYMENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                  </select>
                </Field>
                <Field id="shift" label="Shift" error={errors.shift?.message}>
                  <select id="shift" {...register('shift')} className="field" aria-invalid={Boolean(errors.shift)}>
                    {SHIFTS.map((shift) => <option key={shift} value={shift}>{shift}</option>)}
                  </select>
                </Field>
                <Field id="trade" label="Trade" error={errors.trade?.message}>
                  <input id="trade" {...register('trade')} className="field" list="trade-suggestions" autoComplete="off" aria-invalid={Boolean(errors.trade)} />
                  <datalist id="trade-suggestions">{TRADES.map((trade) => <option key={trade} value={trade} />)}</datalist>
                </Field>
                <Field id="skillLevel" label="Skill level" error={errors.skillLevel?.message}>
                  <select id="skillLevel" {...register('skillLevel')} className="field" aria-invalid={Boolean(errors.skillLevel)}>
                    {SKILL_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
                  </select>
                </Field>
                <Field id="joiningDate" label="Joining date" error={errors.joiningDate?.message}>
                  <input id="joiningDate" type="date" {...register('joiningDate')} className="field" aria-invalid={Boolean(errors.joiningDate)} />
                </Field>
              </div>
            )}

            {/* 3, Government ID */}
            {step === 3 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="idType" label="ID type" error={errors.idType?.message}>
                  <select id="idType" {...register('idType')} className="field" aria-invalid={Boolean(errors.idType)}>
                    {ID_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                  </select>
                </Field>
                <Field id="idNumber" label="ID number" error={errors.idNumber?.message}>
                  <input id="idNumber" {...register('idNumber')} className="field font-mono" autoComplete="off" spellCheck={false} aria-invalid={Boolean(errors.idNumber)} />
                </Field>
                <Field id="idValidUntil" label="Valid until" error={errors.idValidUntil?.message}>
                  <input id="idValidUntil" type="date" {...register('idValidUntil')} className="field" min={todayISO()} aria-invalid={Boolean(errors.idValidUntil)} />
                </Field>
                <Field id="nationality" label="Nationality" error={errors.nationality?.message}>
                  <input id="nationality" {...register('nationality')} className="field" autoComplete="off" aria-invalid={Boolean(errors.nationality)} />
                </Field>
              </div>
            )}

            {/* 4, Documents */}
            {step === 4 && (
              <div className="space-y-4">
                <div className="-mt-3 divide-y divide-line-soft">
                  <CheckField control={control} name="docOriginal" label="Original ID checked against the worker" hint={`${values.idType || 'ID'}, ${values.idNumber ? maskId(values.idNumber) : 'number not entered'}`} />
                  <CheckField control={control} name="docCopy" label="Readable copy of the ID collected" />
                  <CheckField control={control} name="docMedical" label="Medical fitness certificate is valid" hint={values.trade ? `For work as ${String(values.trade).toLowerCase()}` : undefined} />
                  <CheckField control={control} name="docAddress" label="Address proof collected" optional />
                  <CheckField control={control} name="docPolice" label="Police verification on file" optional />
                </div>
                <Field id="docNotes" label="Notes (optional)" error={errors.docNotes?.message}>
                  <textarea id="docNotes" {...register('docNotes')} rows={2} className="field" />
                </Field>
              </div>
            )}

            {/* 5, Eligibility */}
            {step === 5 && (
              <div className="-my-3 divide-y divide-line-soft">
                <CheckField control={control} name="eligAge" label="The worker is 18 or older" hint={age > 0 ? `Age ${age}, from the date of birth` : undefined} />
                <CheckField control={control} name="eligMedical" label="Medically fit for the trade" hint={values.trade ? `${values.trade}, ${String(values.skillLevel).toLowerCase()}` : undefined} />
                <CheckField control={control} name="eligRightToWork" label="ID and right-to-work documents are valid" hint={values.idValidUntil ? `${values.idType} valid until ${formatDate(values.idValidUntil as string)}` : undefined} />
                <CheckField control={control} name="eligNoDuplicate" label="Not already registered on this project" />
                <CheckField control={control} name="eligConsent" label="The worker agrees to the use of their details, the ID card and gate records" />
              </div>
            )}

            {/* 6, Induction plan */}
            {step === 6 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field id="inductionDate" label="Induction date" error={errors.inductionDate?.message}>
                  <input id="inductionDate" type="date" {...register('inductionDate')} className="field" min={todayISO()} aria-invalid={Boolean(errors.inductionDate)} />
                </Field>
                <Field id="inductionTime" label="Start time" error={errors.inductionTime?.message}>
                  <input id="inductionTime" type="time" {...register('inductionTime')} className="field" aria-invalid={Boolean(errors.inductionTime)} />
                </Field>
                <Field id="inductionTrainer" label="Trainer" error={errors.inductionTrainer?.message}>
                  <input id="inductionTrainer" {...register('inductionTrainer')} className="field" autoComplete="off" aria-invalid={Boolean(errors.inductionTrainer)} />
                </Field>
                <Field id="inductionVenue" label="Venue" error={errors.inductionVenue?.message}>
                  <select id="inductionVenue" {...register('inductionVenue')} className="field" aria-invalid={Boolean(errors.inductionVenue)}>
                    {VENUES.map((venue) => <option key={venue} value={venue}>{venue}</option>)}
                  </select>
                </Field>
                <Field id="inductionLanguage" label="Language" error={errors.inductionLanguage?.message}>
                  <select id="inductionLanguage" {...register('inductionLanguage')} className="field" aria-invalid={Boolean(errors.inductionLanguage)}>
                    {LANGUAGES.map((language) => <option key={language} value={language}>{language}</option>)}
                  </select>
                </Field>
              </div>
            )}

            {/* 7, Briefing and PPE */}
            {step === 7 && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field id="inductionCompletedOn" label="Briefing given on" error={errors.inductionCompletedOn?.message}>
                    <input id="inductionCompletedOn" type="date" {...register('inductionCompletedOn')} className="field" max={todayISO()} aria-invalid={Boolean(errors.inductionCompletedOn)} />
                  </Field>
                </div>
                <div className="divide-y divide-line-soft">
                  <CheckField control={control} name="briefingAcknowledged" label="Safety briefing given and understood" hint="Site hazards, assembly points, PPE rules and how to report" />
                  <CheckField control={control} name="ppeIssued" label="PPE issued and signed for" hint="Helmet, safety shoes, hi-vis vest, gloves and PPE for the trade" />
                </div>
                <Field id="inductionRemarks" label="Trainer’s remarks (optional)" error={errors.inductionRemarks?.message}>
                  <textarea id="inductionRemarks" {...register('inductionRemarks')} rows={2} className="field" />
                </Field>
              </div>
            )}

            {/* 8, Review and submit */}
            {step === LAST_STEP && (
              <div className="space-y-5">
                <CardPreview data={cardData} />
                <DetailGrid
                  columns={3}
                  className="grid-cols-2 gap-x-4"
                  items={[
                    { label: 'Gender', value: (values.gender as string) || '' },
                    { label: 'Employment', value: `${(values.employmentType as string) || ''}${values.contractor ? ` · ${values.contractor as string}` : ''}` },
                    { label: 'Shift', value: (values.shift as string) || '' },
                    { label: 'Mobile number', value: (values.phone as string) || '' },
                    { label: 'Date of birth', value: values.dateOfBirth ? `${formatDate(values.dateOfBirth as string)}${age > 0 ? `, age ${age}` : ''}` : '' },
                    { label: 'Government ID', value: `${(values.idType as string) || 'ID'}${values.idNumber ? `, ${maskId(values.idNumber as string)}` : ''}` },
                    { label: 'Emergency contact', value: (values.emergencyContact as string) || '' },
                    { label: 'Induction', value: values.inductionDate ? `${formatDate(values.inductionDate as string)}${values.inductionTime ? `, ${values.inductionTime as string}` : ''}` : '' },
                    { label: 'Trainer', value: (values.inductionTrainer as string) || '' },
                    ...(projects.length > 1 ? [{ label: 'Project', value: projectName }] : []),
                  ]}
                />
                <div className="border-t border-line-soft">
                  <CheckField control={control} name="declaration" label="I checked the original documents with the worker present, and these details are correct" />
                </div>
                {submitError && (
                  <InlineAlert tone="critical" title="The worker was not submitted">
                    {submitError}
                    {createdDraft && (
                      <span className="mt-2 flex flex-wrap items-center gap-2">
                        <span>{createdDraft.code} is saved as a draft record.</span>
                        <Button size="sm" variant="secondary" onClick={() => openRecord({ id: createdDraft.id, type: 'worker', module: 'Workforce' })}>Open the draft</Button>
                      </span>
                    )}
                  </InlineAlert>
                )}
              </div>
            )}
          </div>

          <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-soft px-4 py-3 sm:px-6">
            {step > 1 && <Button variant="secondary" className="h-12 sm:order-1 sm:h-10" icon={<ArrowLeft size={16} />} onClick={back} aria-label={`Back to ${steps[step - 2].title}`}>Back</Button>}
            {step < LAST_STEP ? (
              <Button variant="primary" className={cn('h-12 flex-1 sm:order-3 sm:h-10 sm:flex-none', !draftInfo && 'sm:ml-auto')} onClick={() => void next()}>Save and continue</Button>
            ) : (
              <Button variant="primary" className={cn('h-12 flex-1 sm:order-3 sm:h-10 sm:flex-none', !draftInfo && 'sm:ml-auto')} loading={submitting} disabled={readOnlyScope} onClick={() => void submit()}>Submit for verification</Button>
            )}
            {draftInfo && (
              <div className="flex w-full items-center justify-between gap-2 text-label text-ink-3 sm:order-2 sm:ml-auto sm:w-auto">
                <span>Draft saved {savedLabel(draftInfo.savedAt)}</span>
                <Button variant="ghost" size="xs" className="-mr-2 h-10 sm:hidden" onClick={() => setDiscardOpen(true)}>Discard draft</Button>
              </div>
            )}
          </footer>
        </section>
      </div>

      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent className="max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Discard this draft?</DialogTitle>
          </DialogHeader>
          <DialogBody className="py-4">
            <p className="text-ui leading-relaxed text-ink-2">Everything entered{fullName ? ` for ${fullName}` : ''} will be cleared.</p>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDiscardOpen(false)}>Cancel</Button>
            <Button variant="danger" icon={<Trash2 size={15} />} onClick={discardDraft}>Discard draft</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
