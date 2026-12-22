import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, ArrowRight, BadgeCheck, Building2, CalendarClock, Camera, Check, CheckCircle2, Clock3, FileCheck2, GraduationCap, HardHat,
  IdCard as IdCardIcon, Info, Lock, QrCode, RotateCcw, Send, ShieldAlert, ShieldCheck, Sparkles, Trash2, User, UserCheck, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Controller, useForm, type FieldPath } from 'react-hook-form'
import { z } from 'zod'
import { useApp } from '../lib/app-context'
import { createRecord, transitionRecord } from '../lib/api'
import { uploadPhoto } from '../lib/id-cards'
import { PhotoCaptureDialog } from '../components/idcards/PhotoCapture'
import type { RecordRow } from '../lib/types'
import { cn, formatDate, formatDateTime, generateCode, todayISO } from '../lib/utils'
import { IdCardBack, IdCardFront, type IdCardData } from '../components/brand/IdCard'
import { WorkerPortrait } from '../components/brand/WorkerPortrait'
import { Badge, Button, PageHeader } from '../components/ui/primitives'
import { Checkbox, FieldError } from '../components/ui/controls'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { InlineAlert } from '../components/ui/states'
import { useToast } from '../components/ui/toast'

const DRAFT_KEY = 'sentrava.workerDraft.v2'
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'] as const
const TRADES = ['Mason', 'Steel fixer', 'Carpenter', 'Electrician', 'Plumber', 'Welder', 'Fitter', 'Scaffolder', 'Rigger', 'Plant operator', 'Helper', 'Safety steward', 'Supervisor', 'Surveyor', 'Other']
const ID_TYPES = ['Aadhaar', 'PAN', 'Voter ID', 'Driving Licence', 'Passport'] as const
const LANGUAGES = ['Tamil', 'English', 'Hindi', 'Telugu', 'Malayalam', 'Tanglish'] as const
const VENUES = ['Site induction hall', 'North Gate training room', 'Project office board room', 'Online (video)'] as const

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid date')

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
  // 1 · Personal
  fullName: z.string().trim().min(3, 'Enter the full name as printed on the government ID').max(90, 'Name is too long').regex(/^[\p{L}][\p{L}\s.'-]*$/u, 'Use letters, spaces, dots, apostrophes and hyphens only'),
  phone: z.string().trim().regex(/^[0-9+\s-]{10,16}$/, 'Enter a valid phone number (10–15 digits)'),
  dateOfBirth: dateString.refine((value) => ageOn(value) >= 18, 'Worker must be at least 18 years old').refine((value) => ageOn(value) <= 75, 'Check the date of birth — age looks incorrect'),
  bloodGroup: z.enum(BLOOD_GROUPS),
  emergencyContact: z.string().trim().min(6, 'Enter emergency contact name, relationship and phone').max(120, 'Keep this under 120 characters'),
  photoDataUrl: z.string().default(''),
  // 2 · Contractor & trade
  contractor: z.string().trim().min(2, 'Enter the employer / contractor name').max(90, 'Contractor name is too long'),
  trade: z.string().trim().min(2, 'Select or enter the trade').max(60, 'Trade is too long'),
  skillLevel: z.enum(['Helper', 'Semi-skilled', 'Skilled', 'Supervisor']),
  joiningDate: dateString,
  // 3 · Government ID
  idType: z.enum(ID_TYPES),
  idNumber: z.string().trim().min(4, 'Enter the government ID number').max(24, 'ID number is too long').regex(/^[A-Za-z0-9\s-]+$/, 'Use letters and numbers only'),
  idValidUntil: dateString.refine((value) => value >= todayISO(), 'ID validity cannot be in the past'),
  nationality: z.string().trim().min(2, 'Enter nationality').max(40, 'Nationality is too long'),
  // 4 · Document verification
  docOriginal: z.boolean().refine((value) => value, 'Confirm the original ID was checked'),
  docCopy: z.boolean().refine((value) => value, 'Confirm a readable copy was collected'),
  docAddress: z.boolean(),
  docPolice: z.boolean(),
  docMedical: z.boolean().refine((value) => value, 'Medical fitness confirmation is required for site work'),
  docNotes: z.string().trim().max(300, 'Keep notes under 300 characters').default(''),
  // 5 · Eligibility
  eligAge: z.boolean().refine((value) => value, 'Confirm the worker is 18 or older'),
  eligMedical: z.boolean().refine((value) => value, 'Confirm medical fitness for the assigned trade'),
  eligRightToWork: z.boolean().refine((value) => value, 'Confirm right-to-work documents are valid'),
  eligNoDuplicate: z.boolean().refine((value) => value, 'Confirm no duplicate worker profile exists'),
  eligConsent: z.boolean().refine((value) => value, 'Worker consent is required to register'),
  // 6 · Induction scheduling
  inductionDate: dateString.refine((value) => value >= todayISO(), 'Induction date cannot be in the past'),
  inductionTime: z.string().trim().min(1, 'Choose an induction start time'),
  inductionTrainer: z.string().trim().min(3, 'Enter the induction trainer').max(80, 'Trainer name is too long'),
  inductionVenue: z.enum(VENUES),
  inductionLanguage: z.enum(LANGUAGES),
  // 7 · Induction completion
  inductionCompletedOn: dateString.refine((value) => value <= todayISO(), 'Completion date cannot be in the future').refine((value) => value >= '2000-01-01', 'Choose a valid date'),
  briefingAcknowledged: z.boolean().refine((value) => value, 'Confirm the safety briefing was delivered'),
  ppeIssued: z.boolean().refine((value) => value, 'Confirm PPE was issued and signed for'),
  inductionRemarks: z.string().trim().max(300, 'Keep remarks under 300 characters').default(''),
  // 8 · Digital ID
  declaration: z.boolean().refine((value) => value, 'Confirm the declaration before submitting'),
})

type FormInput = z.input<typeof schema>
type FormOutput = z.output<typeof schema>

const emptyDefaults: FormInput = {
  fullName: '', phone: '', dateOfBirth: '', bloodGroup: '' as FormInput['bloodGroup'], emergencyContact: '', photoDataUrl: '',
  contractor: '', trade: '', skillLevel: 'Skilled', joiningDate: todayISO(),
  idType: 'Aadhaar', idNumber: '', idValidUntil: '', nationality: 'Indian',
  docOriginal: false, docCopy: false, docAddress: false, docPolice: false, docMedical: false, docNotes: '',
  eligAge: false, eligMedical: false, eligRightToWork: false, eligNoDuplicate: false, eligConsent: false,
  inductionDate: '', inductionTime: '09:00', inductionTrainer: '', inductionVenue: 'Site induction hall', inductionLanguage: 'Tamil',
  inductionCompletedOn: todayISO(), briefingAcknowledged: false, ppeIssued: false, inductionRemarks: '',
  declaration: false,
}

const steps = [
  { id: 1, title: 'Personal details', short: 'Personal', description: 'Identity, contact and emergency information', icon: User },
  { id: 2, title: 'Contractor & trade', short: 'Contractor', description: 'Employer, trade and joining date', icon: Building2 },
  { id: 3, title: 'Government ID', short: 'Gov ID', description: 'Identity document type, number and validity', icon: IdCardIcon },
  { id: 4, title: 'Document verification', short: 'Documents', description: 'Check originals and record collected documents', icon: FileCheck2 },
  { id: 5, title: 'Eligibility', short: 'Eligibility', description: 'Age, fitness, right-to-work and consent', icon: ShieldCheck },
  { id: 6, title: 'Induction scheduling', short: 'Schedule', description: 'Plan the site induction session', icon: CalendarClock },
  { id: 7, title: 'Induction completion', short: 'Induction', description: 'Record briefing, PPE issue and acknowledgements', icon: GraduationCap },
  { id: 8, title: 'Digital ID generation', short: 'Digital ID', description: 'Preview the ID card and submit for verification', icon: QrCode },
] as const

const STEP_FIELDS: Record<number, FieldPath<FormInput>[]> = {
  1: ['fullName', 'phone', 'dateOfBirth', 'bloodGroup', 'emergencyContact'],
  2: ['contractor', 'trade', 'skillLevel', 'joiningDate'],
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

function buildMeta(values: FormOutput): Record<string, unknown> {
  return {
    bloodGroup: values.bloodGroup,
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

interface SubmittedInfo { code: string; record: RecordRow; values: FormOutput; at: string }

export function WorkerRegistrationPage() {
  const { projectId, projects, setProjectId, navigate, openRecord } = useApp()
  const queryClient = useQueryClient()
  const toast = useToast()
  const activeProject = projects.find((project) => project.id === projectId)
  const readOnlyScope = projectId === 'all'
  const [draftInfo, setDraftInfo] = useState<{ savedAt: number } | null>(() => {
    try { const raw = window.localStorage.getItem(`${DRAFT_KEY}.savedAt`); return raw ? { savedAt: Number(raw) } : null } catch { return null }
  })
  const [draft] = useState<Partial<FormInput> | null>(() => loadDraft())
  const [workerCode, setWorkerCode] = useState<string>(() => generateCode('WRK'))
  const [step, setStep] = useState(1)
  const [maxStep, setMaxStep] = useState(1)
  const [submitted, setSubmitted] = useState<SubmittedInfo | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [createdDraft, setCreatedDraft] = useState<{ id: string; code: string; version: number } | null>(null)
  const [showDraftBanner, setShowDraftBanner] = useState(Boolean(draft))
  const [photoOpen, setPhotoOpen] = useState(false)
  const stepTop = useRef<HTMLDivElement>(null)
  const hydrated = useRef(false)

  const defaults = useMemo<FormInput>(() => ({ ...emptyDefaults, ...(draft ?? {}), joiningDate: (draft?.joiningDate as string) || todayISO(), photoDataUrl: (draft?.photoDataUrl as string) || '' }), [draft])

  const { register, control, watch, setValue, trigger, getValues, reset, formState: { errors } } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
    mode: 'onTouched',
  })
  const values = watch()

  // Auto-save the draft locally on every change until the worker is submitted.
  useEffect(() => {
    if (submitted) return
    const subscription = watch((current) => {
      if (!hydrated.current) { hydrated.current = true; return }
      try {
        const payload = JSON.stringify(current)
        window.localStorage.setItem(DRAFT_KEY, payload)
        window.localStorage.setItem(`${DRAFT_KEY}.savedAt`, String(Date.now()))
        setDraftInfo({ savedAt: Date.now() })
      } catch { /* storage full or unavailable */ }
    })
    hydrated.current = true
    return () => subscription.unsubscribe()
  }, [watch, submitted])

  const photo = typeof values.photoDataUrl === 'string' ? values.photoDataUrl : ''
  const age = ageOn(typeof values.dateOfBirth === 'string' ? values.dateOfBirth : '')
  const liveCode = workerCode
  const projectName = readOnlyScope ? 'Select a project' : activeProject?.name ?? 'Project'

  const cardData: IdCardData = useMemo(() => ({
    name: (values.fullName || '').trim() || 'Worker name',
    code: liveCode,
    role: (values.trade || '').trim() || 'Trade pending',
    contractor: (values.contractor || '').trim() || 'Contractor pending',
    project: projectName,
    site: activeProject?.code ?? 'SITE',
    bloodGroup: values.bloodGroup || undefined,
    validUntil: values.idValidUntil || undefined,
    issued: todayISO(),
    idNumber: values.idNumber || undefined,
    phone: values.phone || undefined,
    emergency: values.emergencyContact || undefined,
    photoUrl: photo || undefined,
    status: submitted ? submitted.record.status : 'Draft',
  }), [values.fullName, values.trade, values.contractor, values.bloodGroup, values.idValidUntil, values.idNumber, values.phone, values.emergencyContact, liveCode, photo, projectName, activeProject?.code, submitted])

  const goToStep = (next: number) => {
    setStep(next)
    window.setTimeout(() => stepTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40)
  }

  const next = async () => {
    const valid = await trigger(STEP_FIELDS[step])
    if (!valid) {
      toast.toast({ title: 'Please complete this step', description: 'Fix the highlighted fields before continuing.', variant: 'warning' })
      return
    }
    const target = Math.min(8, step + 1)
    setMaxStep((current) => Math.max(current, target))
    goToStep(target)
  }

  const back = () => goToStep(Math.max(1, step - 1))

  const jumpTo = (target: number) => {
    if (target <= maxStep) goToStep(target)
  }

  const discardDraft = () => {
    try {
      window.localStorage.removeItem(DRAFT_KEY)
      window.localStorage.removeItem(`${DRAFT_KEY}.savedAt`)
    } catch { /* ignore */ }
    reset(emptyDefaults)
    setWorkerCode(generateCode('WRK'))
    setDraftInfo(null)
    setShowDraftBanner(false)
    setMaxStep(1)
    goToStep(1)
    toast.toast({ title: 'Draft discarded', description: 'The onboarding form has been reset.', variant: 'info' })
  }

  const onPhoto = (dataUrl: string) => {
    setValue('photoDataUrl', dataUrl, { shouldDirty: true })
    toast.success('Photo added', 'It is saved when you submit the worker, and printed on the ID card.')
  }

  const openConfirm = async () => {
    if (readOnlyScope) {
      toast.toast({ title: 'Select a specific project first', description: 'Portfolio scope is read-only. Choose the project this worker is joining.', variant: 'warning' })
      return
    }
    const valid = await trigger()
    if (!valid) {
      const firstInvalidStep = steps.find((entry) => STEP_FIELDS[entry.id]?.some((field) => Boolean(errors[field as keyof FormOutput])))?.id
      if (firstInvalidStep) goToStep(firstInvalidStep)
      toast.toast({ title: 'Some details need attention', description: 'Review the highlighted steps before submitting the worker.', variant: 'warning' })
      return
    }
    setSubmitError(null)
    setConfirmOpen(true)
  }

  const confirmSubmit = async () => {
    if (submitting) return
    const parsed = schema.safeParse(getValues())
    if (!parsed.success) { setSubmitError(parsed.error.issues[0]?.message ?? 'Some details are invalid.'); return }
    const data = parsed.data
    const project = activeProject
    if (!project) { setSubmitError('Select an active project before submitting.'); return }
    setSubmitting(true)
    setSubmitError(null)
    try {
      let draftRecord = createdDraft
      if (!draftRecord) {
        const created = await createRecord({
          module: 'Workforce',
          type: 'worker',
          name: data.fullName,
          code: liveCode,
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
          toast.toast({ title: 'Photo not saved', description: `${(photoError as Error).message} Add it later from Digital ID Cards.`, variant: 'warning' })
        }
      }
      const response = await transitionRecord(draftRecord.id, {
        action: 'submit_for_verification',
        expectedVersion: draftRecord.version,
        evidence: { identity_checked: true, eligibility_reviewed: true },
      })
      try {
        window.localStorage.removeItem(DRAFT_KEY)
        window.localStorage.removeItem(`${DRAFT_KEY}.savedAt`)
      } catch { /* ignore */ }
      setSubmitted({ code: draftRecord.code, record: response.record, values: data, at: new Date().toISOString() })
      setConfirmOpen(false)
      setDraftInfo(null)
      setShowDraftBanner(false)
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['records'] }),
        queryClient.invalidateQueries({ queryKey: ['gate'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['overview'] }),
        queryClient.invalidateQueries({ queryKey: ['audit'] }),
      ])
      toast.success(`${draftRecord.code} submitted for verification`, `${data.fullName} is now in the verification queue. The digital ID remains provisional until verified and inducted.`)
      window.setTimeout(() => stepTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
    } catch (caught) {
      setSubmitError((caught as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const startAnother = () => {
    setSubmitted(null)
    setCreatedDraft(null)
    setSubmitError(null)
    setWorkerCode(generateCode('WRK'))
    reset({ ...emptyDefaults, joiningDate: todayISO() })
    setMaxStep(1)
    setDraftInfo(null)
    setShowDraftBanner(false)
    goToStep(1)
  }

  // ------------------------------------------------------------------ Submitted (locked) view
  if (submitted) {
    return (
      <div className="space-y-5" ref={stepTop}>
        <PageHeader eyebrow="Workforce · Worker Registration" title="Worker submitted for verification" description="The onboarding record is saved. This registration is now locked and waiting for an independent verifier." />
        <section className="relative overflow-hidden rounded-[1.35rem] border border-success/30 bg-gradient-to-br from-success-soft via-surface to-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-start gap-4">
            <span className="grid size-14 shrink-0 place-items-center rounded-2xl border border-success/30 bg-surface text-success shadow-sm"><CheckCircle2 size={26} /></span>
            <div className="min-w-0 flex-1">
              <div className="eyebrow text-success">Step 8 of 8 complete · Record locked</div>
              <h2 className="mt-1 font-display text-[22px] font-semibold tracking-tight text-ink sm:text-[26px]">{submitted.values.fullName} · <span className="font-mono text-[18px] text-gold">{submitted.code}</span></h2>
              <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-ink-2">Saved to <span className="font-semibold text-ink">{projectName}</span> with status <span className="font-bold text-warning">Pending verification</span> at {formatDateTime(submitted.at)}. Identity verification, induction sign-off and final ID activation follow the controlled workflow below.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Badge tone="warning" dot>Pending verification</Badge>
                <Badge tone="neutral">Digital ID provisional</Badge>
                <Badge tone="info">Not yet valid for gate access</Badge>
              </div>
            </div>
          </div>
        </section>

        <div className="grid gap-4 xl:grid-cols-12">
          <section className="surface p-4 sm:p-5 xl:col-span-5">
            <div className="eyebrow mb-3">What happens next</div>
            <ol className="space-y-3.5">
              {[
                { title: 'Independent identity verification', body: 'A Workforce Admin, Project Admin or Org Admin — a different person from the submitter — checks the original ID and verifies the worker.', state: 'current' },
                { title: 'Schedule & complete site induction', body: 'After verification, schedule the induction and record completion with the trainer and PPE sign-off. The worker becomes Active.', state: 'next' },
                { title: 'Digital ID becomes valid', body: 'Only an Active worker can be admitted at the gate. Until then, the ID card preview stays clearly marked as provisional.', state: 'next' },
              ].map((item, index) => (
                <li key={item.title} className="flex gap-3">
                  <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg border font-mono text-[11px] font-bold', item.state === 'current' ? 'border-warning/30 bg-warning-soft text-warning' : 'border-line bg-surface-2 text-ink-3')}>{index + 1}</span>
                  <div>
                    <div className="text-[12.5px] font-bold text-ink">{item.title}</div>
                    <div className="mt-0.5 text-[11.5px] leading-relaxed text-ink-2">{item.body}</div>
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-4 rounded-xl border border-info/25 bg-info-soft/60 px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-2">
              <span className="font-bold text-info">Self-approval separation.</span> This local workspace is configured with a single actor (<span className="font-mono text-[10.5px]">local-developer</span>), so the submit event recorded here cannot also verify the worker. Start the API with a second <span className="font-mono text-[10.5px]">SENTRAVA_DEV_ACTOR_ID</span> to complete verification.
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" size="sm" icon={<UserCheck size={13} />} onClick={() => openRecord({ id: submitted.record.id, type: 'worker', module: submitted.record.module })}>Open worker record</Button>
              <Button variant="secondary" size="sm" icon={<IdCardIcon size={13} />} onClick={() => navigate('id-cards')}>Digital ID cards</Button>
              <Button variant="secondary" size="sm" icon={<RotateCcw size={13} />} onClick={startAnother}>Register another worker</Button>
            </div>
          </section>

          <section className="surface p-4 sm:p-5 xl:col-span-7">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="eyebrow">Digital ID preview · provisional</div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/30 bg-warning-soft px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] text-warning"><Lock size={11} />Locked after submission</span>
            </div>
            <IdCardFront data={{ ...cardData, status: submitted.record.status }} />
            <div className="mt-4"><IdCardBack data={{ ...cardData, status: submitted.record.status }} /></div>
            <p className="mt-3 text-[10.5px] leading-relaxed text-ink-3">The card’s QR code is created in Digital ID Cards. Until {submitted.code} is verified and inducted, the gate refuses the card and a phone scan shows “Not cleared yet”.</p>
          </section>
        </div>
      </div>
    )
  }

  // ------------------------------------------------------------------ Wizard
  return (
    <div className="space-y-5" ref={stepTop}>
      <PageHeader
        eyebrow="Workforce · Worker Registration"
        title="Worker Registration"
        description="Onboard a worker through eight guided steps — personal details, contractor, government ID, document verification, eligibility, induction and digital ID."
        actions={
          <>
            {draftInfo && (
              <span className="hidden items-center gap-1.5 text-[10.5px] font-semibold text-ink-3 sm:inline-flex"><CheckCircle2 size={12} className="text-success" />Draft auto-saved {formatDateTime(new Date(draftInfo.savedAt).toISOString())}</span>
            )}
            <Button variant="ghost" size="sm" icon={<Trash2 size={13} />} onClick={discardDraft} disabled={!draftInfo && step === 1}>Discard draft</Button>
          </>
        }
      />

      {readOnlyScope && (
        <InlineAlert tone="warning" title="Select a specific project before registering a worker">
          Portfolio scope is read-only. Choose the project this worker is joining:
          <div className="mt-2 flex flex-wrap gap-2">
            {projects.map((project) => <Button key={project.id} size="xs" variant="secondary" onClick={() => setProjectId(project.id)}>{project.name}</Button>)}
          </div>
        </InlineAlert>
      )}

      {showDraftBanner && draft && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-info/25 bg-info-soft px-3.5 py-2.5 text-[11.5px] text-ink-2 animate-fade-in">
          <Info size={14} className="shrink-0 text-info" />
          <span className="min-w-0 flex-1">A saved draft from this device was restored. Continue where you left off, or discard it to start fresh.</span>
          <button type="button" onClick={() => setShowDraftBanner(false)} className="grid size-6 place-items-center rounded-md text-ink-3 hover:bg-surface hover:text-ink" aria-label="Dismiss draft notice"><X size={13} /></button>
        </div>
      )}

      {/* Mobile stepper */}
      <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden" role="tablist" aria-label="Onboarding steps">
        {steps.map((entry) => {
          const active = entry.id === step
          const done = entry.id < step
          const reachable = entry.id <= maxStep
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={!reachable}
              onClick={() => jumpTo(entry.id)}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-bold transition-colors',
                active ? 'border-gold-bright/50 bg-gold-soft text-gold' : done ? 'border-success/30 bg-success-soft text-success' : reachable ? 'border-line bg-surface-2 text-ink-2' : 'border-line bg-surface-2 text-ink-3 opacity-60',
              )}
            >
              {done ? <Check size={12} strokeWidth={3} /> : <span className="font-mono text-[10px]">{entry.id}</span>}
              {entry.short}
            </button>
          )
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Desktop step navigator */}
        <aside className="hidden lg:col-span-3 lg:block">
          <div className="surface sticky top-[84px] p-3">
            <div className="flex items-center justify-between px-2 pb-2 pt-1">
              <span className="eyebrow">Onboarding steps</span>
              <span className="font-mono text-[10.5px] font-bold text-ink-3">{step} / 8</span>
            </div>
            <div className="mb-2 h-1 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-gold-bright transition-[width] duration-500" style={{ width: `${(step / 8) * 100}%` }} /></div>
            <ol className="space-y-0.5">
              {steps.map((entry) => {
                const Icon = entry.icon
                const active = entry.id === step
                const done = entry.id < step
                const reachable = entry.id <= maxStep
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => jumpTo(entry.id)}
                      disabled={!reachable}
                      aria-current={active ? 'step' : undefined}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors',
                        active ? 'bg-gold-soft ring-1 ring-gold-bright/30' : reachable ? 'hover:bg-surface-2' : 'opacity-50',
                        !reachable && 'cursor-not-allowed',
                      )}
                    >
                      <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg border', active ? 'border-gold-bright/40 bg-gold-bright text-[#101827]' : done ? 'border-success/30 bg-success-soft text-success' : 'border-line bg-surface-2 text-ink-3')}>
                        {done ? <Check size={13} strokeWidth={3} /> : <Icon size={14} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-[12px] font-bold', active ? 'text-ink' : 'text-ink-2')}>{entry.title}</span>
                        <span className="block truncate text-[10px] text-ink-3">{done ? 'Completed' : entry.description}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
            <div className="mt-3 rounded-xl border border-line-soft bg-surface-2/50 px-3 py-2.5 text-[10.5px] leading-relaxed text-ink-3">
              Drafts are saved automatically in this browser until the worker is submitted. Submitting creates a real worker record with status <span className="font-bold text-ink-2">Pending verification</span>.
            </div>
          </div>
        </aside>

        {/* Form card */}
        <section className="min-w-0 lg:col-span-9">
          <div className="surface overflow-hidden">
            <header className="flex flex-wrap items-center gap-3 border-b border-line-soft bg-surface-2/40 px-4 py-4 sm:px-6">
              {(() => { const entry = steps[step - 1]; const Icon = entry.icon; return (
                <>
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-gold-bright/30 bg-gold-soft text-gold"><Icon size={18} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-gold">Step {step} of 8</div>
                    <h2 className="font-display text-[18px] font-semibold tracking-tight text-ink">{entry.title}</h2>
                    <p className="mt-0.5 text-[11.5px] text-ink-2">{entry.description} · {step === 8 ? 'Review and submit' : projectName}</p>
                  </div>
                </>
              ) })()}
            </header>

            <div className="p-4 sm:p-6">
              {/* STEP 1 · PERSONAL */}
              {step === 1 && (
                <div className="animate-fade-in">
                  <div className="flex flex-col gap-5 sm:flex-row">
                    <div className="mx-auto w-36 shrink-0 sm:mx-0">
                      <div className="relative">
                        <WorkerPortrait name={(values.fullName as string) || 'Worker'} code={liveCode} photoUrl={photo || undefined} className="aspect-[4/5] w-full border border-line" />
                        {photo && (
                          <button type="button" onClick={() => setValue('photoDataUrl', '', { shouldDirty: true })} className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-lg bg-black/60 text-white backdrop-blur hover:bg-critical" aria-label="Remove photograph"><X size={13} /></button>
                        )}
                      </div>
                      <Button variant={photo ? 'secondary' : 'primary'} size="sm" className="mt-2 w-full" icon={<Camera size={13} />} onClick={() => setPhotoOpen(true)}>{photo ? 'Retake photo' : 'Take or upload photo'}</Button>
                      <p className="mt-1.5 text-center text-[10px] leading-snug text-ink-3">Face photo for the ID card and the gate check.</p>
                      <PhotoCaptureDialog open={photoOpen} onOpenChange={setPhotoOpen} personName={(values.fullName as string) || undefined} onConfirm={onPhoto} />
                    </div>
                    <div className="grid min-w-0 flex-1 gap-4 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <label htmlFor="fullName" className="label">Full name (as on government ID) <span className="text-critical">*</span></label>
                        <input id="fullName" {...register('fullName')} className="field" placeholder="e.g. Karthik Subramanian" autoComplete="name" aria-invalid={Boolean(errors.fullName)} />
                        <FieldError message={errors.fullName?.message} />
                      </div>
                      <div>
                        <label htmlFor="phone" className="label">Mobile number <span className="text-critical">*</span></label>
                        <input id="phone" {...register('phone')} className="field" placeholder="+91 98400 12345" inputMode="tel" aria-invalid={Boolean(errors.phone)} />
                        <FieldError message={errors.phone?.message} />
                      </div>
                      <div>
                        <label htmlFor="dateOfBirth" className="label">Date of birth <span className="text-critical">*</span> {age > 0 && <span className={cn('ml-1 font-bold', age >= 18 ? 'text-success' : 'text-critical')}>· age {age}</span>}</label>
                        <input id="dateOfBirth" type="date" {...register('dateOfBirth')} className="field" max={todayISO()} aria-invalid={Boolean(errors.dateOfBirth)} />
                        <FieldError message={errors.dateOfBirth?.message} />
                      </div>
                      <div>
                        <label htmlFor="bloodGroup" className="label">Blood group <span className="text-critical">*</span></label>
                        <select id="bloodGroup" {...register('bloodGroup')} className="field" aria-invalid={Boolean(errors.bloodGroup)}>
                          <option value="">Select blood group</option>
                          {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                        </select>
                        <FieldError message={errors.bloodGroup?.message} />
                      </div>
                      <div>
                        <label htmlFor="emergencyContact" className="label">Emergency contact <span className="text-critical">*</span></label>
                        <input id="emergencyContact" {...register('emergencyContact')} className="field" placeholder="Name · relationship · phone" aria-invalid={Boolean(errors.emergencyContact)} />
                        <FieldError message={errors.emergencyContact?.message} />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 2 · CONTRACTOR */}
              {step === 2 && (
                <div className="grid animate-fade-in gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="contractor" className="label">Employer / contractor <span className="text-critical">*</span></label>
                    <input id="contractor" {...register('contractor')} className="field" placeholder="e.g. Metro Contractors" list="contractor-suggestions" aria-invalid={Boolean(errors.contractor)} />
                    <datalist id="contractor-suggestions"><option value="Metro Contractors" /><option value="North Infra Ltd." /><option value="East Safety Co." /><option value="Tunnelling JV" /></datalist>
                    <FieldError message={errors.contractor?.message} />
                    <p className="mt-1 text-[10.5px] text-ink-3">This becomes the worker’s owner in registers, reports and the ID card.</p>
                  </div>
                  <div>
                    <label htmlFor="trade" className="label">Trade / designation <span className="text-critical">*</span></label>
                    <input id="trade" {...register('trade')} className="field" placeholder="e.g. Steel fixer" list="trade-suggestions" aria-invalid={Boolean(errors.trade)} />
                    <datalist id="trade-suggestions">{TRADES.map((trade) => <option key={trade} value={trade} />)}</datalist>
                    <FieldError message={errors.trade?.message} />
                  </div>
                  <div>
                    <label htmlFor="skillLevel" className="label">Skill level <span className="text-critical">*</span></label>
                    <select id="skillLevel" {...register('skillLevel')} className="field" aria-invalid={Boolean(errors.skillLevel)}>
                      {['Helper', 'Semi-skilled', 'Skilled', 'Supervisor'].map((level) => <option key={level} value={level}>{level}</option>)}
                    </select>
                    <FieldError message={errors.skillLevel?.message} />
                  </div>
                  <div>
                    <label htmlFor="joiningDate" className="label">Joining / mobilisation date <span className="text-critical">*</span></label>
                    <input id="joiningDate" type="date" {...register('joiningDate')} className="field" aria-invalid={Boolean(errors.joiningDate)} />
                    <FieldError message={errors.joiningDate?.message} />
                  </div>
                  <div className="sm:col-span-2 rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-2">
                    <span className="font-bold text-ink">Project assignment:</span> {readOnlyScope ? 'No project selected (portfolio scope is read-only).' : `${activeProject?.name} (${activeProject?.code}) · ${activeProject?.location ?? 'Location not set'}`}. Workers are onboarded into the active project only.
                  </div>
                </div>
              )}

              {/* STEP 3 · GOV ID */}
              {step === 3 && (
                <div className="animate-fade-in">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="idType" className="label">Government ID type <span className="text-critical">*</span></label>
                      <select id="idType" {...register('idType')} className="field" aria-invalid={Boolean(errors.idType)}>
                        {ID_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                      </select>
                      <FieldError message={errors.idType?.message} />
                    </div>
                    <div>
                      <label htmlFor="idNumber" className="label">ID number <span className="text-critical">*</span></label>
                      <input id="idNumber" {...register('idNumber')} className="field font-mono uppercase" placeholder="e.g. 4821 7734 9012" autoComplete="off" spellCheck={false} aria-invalid={Boolean(errors.idNumber)} />
                      <FieldError message={errors.idNumber?.message} />
                    </div>
                    <div>
                      <label htmlFor="idValidUntil" className="label">ID valid until <span className="text-critical">*</span></label>
                      <input id="idValidUntil" type="date" {...register('idValidUntil')} className="field" min={todayISO()} aria-invalid={Boolean(errors.idValidUntil)} />
                      <FieldError message={errors.idValidUntil?.message} />
                    </div>
                    <div>
                      <label htmlFor="nationality" className="label">Nationality <span className="text-critical">*</span></label>
                      <input id="nationality" {...register('nationality')} className="field" autoComplete="country-name" aria-invalid={Boolean(errors.nationality)} />
                      <FieldError message={errors.nationality?.message} />
                    </div>
                  </div>
                  <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-2">
                    <ShieldCheck size={15} className="mt-0.5 shrink-0 text-info" />
                    <span>The ID number is stored in the local SQLite workspace and shown on the back-office record. The printed card only shows the worker ID and QR credential — never the full government ID number.</span>
                  </div>
                </div>
              )}

              {/* STEP 4 · DOCUMENT VERIFICATION */}
              {step === 4 && (
                <div className="animate-fade-in space-y-4">
                  <div className="rounded-xl border border-line-soft bg-surface-2/40 p-3.5">
                    <div className="eyebrow mb-1">Document checklist</div>
                    <p className="text-[11.5px] leading-relaxed text-ink-2">Tick each item you have physically verified while the worker is present. Mandatory items are marked <span className="text-critical">*</span>.</p>
                  </div>
                  <div className="grid gap-2.5">
                    {([
                      { name: 'docOriginal', label: 'Original government ID checked against the worker', hint: `${values.idType || 'ID'} · ${values.idNumber || 'number not entered'}`, required: true },
                      { name: 'docCopy', label: 'Readable copy of ID collected for the personnel file', hint: 'Stored with the contractor onboarding pack', required: true },
                      { name: 'docMedical', label: 'Medical fitness certificate valid for the assigned trade', hint: `Trade: ${values.trade || 'not selected'}`, required: true },
                      { name: 'docAddress', label: 'Address proof collected', hint: 'Optional for site records', required: false },
                      { name: 'docPolice', label: 'Police verification / background check on file', hint: 'Where required by the client or law', required: false },
                    ] as Array<{ name: FieldPath<FormInput>; label: string; hint: string; required: boolean }>).map((item) => (
                      <Controller
                        key={item.name}
                        control={control}
                        name={item.name as 'docOriginal'}
                        render={({ field }) => (
                          <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors', field.value ? 'border-success/30 bg-success-soft/50' : 'border-line bg-surface-2/40 hover:border-ink-3/40')}>
                            <Checkbox checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} className="mt-0.5" />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[12.5px] font-bold text-ink">{item.label} {item.required && <span className="text-critical">*</span>}</span>
                              <span className="mt-0.5 block text-[10.5px] text-ink-3">{item.hint}</span>
                            </span>
                          </label>
                        )}
                      />
                    ))}
                  </div>
                  {(['docOriginal', 'docCopy', 'docMedical'] as const).map((key) => errors[key]?.message ? <FieldError key={key} message={String(errors[key]?.message)} /> : null)}
                  <div>
                    <label htmlFor="docNotes" className="label">Verification notes (optional)</label>
                    <textarea id="docNotes" {...register('docNotes')} rows={2} className="field resize-y" placeholder="e.g. Name mismatch explained by affidavit; copy attested by contractor HR." />
                    <FieldError message={errors.docNotes?.message} />
                  </div>
                </div>
              )}

              {/* STEP 5 · ELIGIBILITY */}
              {step === 5 && (
                <div className="animate-fade-in space-y-4">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-3">
                      <div className="text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">Age at registration</div>
                      <div className="mt-1 flex items-baseline gap-2"><span className={cn('font-display text-[22px] font-semibold', age >= 18 ? 'text-success' : 'text-critical')}>{age > 0 ? `${age} yrs` : '—'}</span><span className="text-[10.5px] text-ink-2">Minimum 18 required</span></div>
                    </div>
                    <div className="rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-3">
                      <div className="text-[9.5px] font-extrabold uppercase tracking-[0.13em] text-ink-3">Assignment</div>
                      <div className="mt-1 truncate text-[13px] font-bold text-ink">{(values.trade as string) || 'Trade pending'} · {(values.skillLevel as string) || '—'}</div>
                      <div className="truncate text-[10.5px] text-ink-2">{(values.contractor as string) || 'Contractor pending'}</div>
                    </div>
                  </div>
                  <div className="grid gap-2.5">
                    {([
                      { name: 'eligAge', label: 'Worker is 18 years or older', hint: 'Verified against the government ID date of birth' },
                      { name: 'eligMedical', label: 'Medically fit for the assigned trade and site conditions', hint: 'Medical certificate reviewed in the previous step' },
                      { name: 'eligRightToWork', label: 'Right-to-work and identity documents are valid', hint: `${values.idType || 'ID'} valid until ${values.idValidUntil ? formatDate(values.idValidUntil as string) : 'not set'}` },
                      { name: 'eligNoDuplicate', label: 'No existing or duplicate worker profile in this project', hint: 'Checked against the live workforce register' },
                      { name: 'eligConsent', label: 'Worker consent recorded for data use, ID card and gate tracking', hint: 'Explained in a language the worker understands' },
                    ] as Array<{ name: 'eligAge' | 'eligMedical' | 'eligRightToWork' | 'eligNoDuplicate' | 'eligConsent'; label: string; hint: string }>).map((item) => (
                      <Controller
                        key={item.name}
                        control={control}
                        name={item.name}
                        render={({ field }) => (
                          <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors', field.value ? 'border-success/30 bg-success-soft/50' : 'border-line bg-surface-2/40 hover:border-ink-3/40')}>
                            <Checkbox checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} className="mt-0.5" />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[12.5px] font-bold text-ink">{item.label} <span className="text-critical">*</span></span>
                              <span className="mt-0.5 block text-[10.5px] text-ink-3">{item.hint}</span>
                            </span>
                          </label>
                        )}
                      />
                    ))}
                  </div>
                  {(['eligAge', 'eligMedical', 'eligRightToWork', 'eligNoDuplicate', 'eligConsent'] as const).map((key) => errors[key]?.message ? <FieldError key={key} message={String(errors[key]?.message)} /> : null)}
                  <div className="flex items-start gap-2.5 rounded-xl border border-warning/25 bg-warning-soft/60 px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-2">
                    <ShieldAlert size={15} className="mt-0.5 shrink-0 text-warning" />
                    <span>Eligibility is declared at registration. Final authorisation for gate access is only granted after independent verification and completed induction.</span>
                  </div>
                </div>
              )}

              {/* STEP 6 · INDUCTION SCHEDULING */}
              {step === 6 && (
                <div className="animate-fade-in grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="inductionDate" className="label">Induction date <span className="text-critical">*</span></label>
                    <input id="inductionDate" type="date" {...register('inductionDate')} className="field" min={todayISO()} aria-invalid={Boolean(errors.inductionDate)} />
                    <FieldError message={errors.inductionDate?.message} />
                  </div>
                  <div>
                    <label htmlFor="inductionTime" className="label">Start time <span className="text-critical">*</span></label>
                    <input id="inductionTime" type="time" {...register('inductionTime')} className="field" aria-invalid={Boolean(errors.inductionTime)} />
                    <FieldError message={errors.inductionTime?.message} />
                  </div>
                  <div>
                    <label htmlFor="inductionTrainer" className="label">Induction trainer <span className="text-critical">*</span></label>
                    <input id="inductionTrainer" {...register('inductionTrainer')} className="field" placeholder="e.g. Priya Selvam (HSE)" aria-invalid={Boolean(errors.inductionTrainer)} />
                    <FieldError message={errors.inductionTrainer?.message} />
                  </div>
                  <div>
                    <label htmlFor="inductionVenue" className="label">Venue <span className="text-critical">*</span></label>
                    <select id="inductionVenue" {...register('inductionVenue')} className="field" aria-invalid={Boolean(errors.inductionVenue)}>
                      {VENUES.map((venue) => <option key={venue} value={venue}>{venue}</option>)}
                    </select>
                    <FieldError message={errors.inductionVenue?.message} />
                  </div>
                  <div>
                    <label htmlFor="inductionLanguage" className="label">Delivery language <span className="text-critical">*</span></label>
                    <select id="inductionLanguage" {...register('inductionLanguage')} className="field" aria-invalid={Boolean(errors.inductionLanguage)}>
                      {LANGUAGES.map((language) => <option key={language} value={language}>{language}</option>)}
                    </select>
                    <FieldError message={errors.inductionLanguage?.message} />
                  </div>
                  <div className="sm:col-span-2 flex items-start gap-2.5 rounded-xl border border-line-soft bg-surface-2/50 px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-2">
                    <CalendarClock size={15} className="mt-0.5 shrink-0 text-info" />
                    <span>The induction can only be completed after independent identity verification. The scheduled date, trainer and venue are saved on the worker profile so the Workforce team can run the session.</span>
                  </div>
                </div>
              )}

              {/* STEP 7 · INDUCTION COMPLETION */}
              {step === 7 && (
                <div className="animate-fade-in space-y-4">
                  <div className="rounded-xl border border-line-soft bg-surface-2/40 px-3.5 py-3">
                    <div className="eyebrow mb-1">Induction briefing record</div>
                    <p className="text-[11.5px] leading-relaxed text-ink-2">Scheduled for <span className="font-bold text-ink">{values.inductionDate ? formatDate(values.inductionDate as string) : '—'}</span> at <span className="font-bold text-ink">{(values.inductionTime as string) || '—'}</span> · <span className="font-bold text-ink">{(values.inductionVenue as string) || '—'}</span> · Trainer <span className="font-bold text-ink">{(values.inductionTrainer as string) || '—'}</span> · {(values.inductionLanguage as string) || '—'}.</p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="inductionCompletedOn" className="label">Briefing delivered on <span className="text-critical">*</span></label>
                      <input id="inductionCompletedOn" type="date" {...register('inductionCompletedOn')} className="field" max={todayISO()} aria-invalid={Boolean(errors.inductionCompletedOn)} />
                      <FieldError message={errors.inductionCompletedOn?.message} />
                    </div>
                    <div className="flex items-end">
                      <div className="rounded-xl border border-info/25 bg-info-soft/60 px-3.5 py-2.5 text-[11px] leading-snug text-ink-2">
                        <span className="font-bold text-info">Official sign-off:</span> a Workforce Admin or Safety Manager confirms induction completion in the workflow after verification. This entry captures the briefing record now.
                      </div>
                    </div>
                  </div>
                  <div className="grid gap-2.5">
                    {([
                      { name: 'briefingAcknowledged', label: 'Safety induction briefing delivered and understood', hint: 'Site hazards, emergency assembly points, PPE rules and reporting culture' },
                      { name: 'ppeIssued', label: 'PPE issued and signed for', hint: 'Helmet, safety shoes, hi-vis vest, gloves and trade-specific PPE' },
                    ] as Array<{ name: 'briefingAcknowledged' | 'ppeIssued'; label: string; hint: string }>).map((item) => (
                      <Controller
                        key={item.name}
                        control={control}
                        name={item.name}
                        render={({ field }) => (
                          <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors', field.value ? 'border-success/30 bg-success-soft/50' : 'border-line bg-surface-2/40 hover:border-ink-3/40')}>
                            <Checkbox checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} className="mt-0.5" />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[12.5px] font-bold text-ink">{item.label} <span className="text-critical">*</span></span>
                              <span className="mt-0.5 block text-[10.5px] text-ink-3">{item.hint}</span>
                            </span>
                          </label>
                        )}
                      />
                    ))}
                  </div>
                  {(['briefingAcknowledged', 'ppeIssued'] as const).map((key) => errors[key]?.message ? <FieldError key={key} message={String(errors[key]?.message)} /> : null)}
                  <div>
                    <label htmlFor="inductionRemarks" className="label">Trainer remarks (optional)</label>
                    <textarea id="inductionRemarks" {...register('inductionRemarks')} rows={2} className="field resize-y" placeholder="e.g. Attended in Tamil; PPE fit checked; toolbox talk planned for first shift." />
                    <FieldError message={errors.inductionRemarks?.message} />
                  </div>
                </div>
              )}

              {/* STEP 8 · DIGITAL ID */}
              {step === 8 && (
                <div className="animate-fade-in space-y-5">
                  <div className="flex flex-col gap-4 rounded-2xl border border-line-soft bg-surface-2/40 p-4 sm:flex-row sm:items-center">
                    <WorkerPortrait name={(values.fullName as string) || 'Worker'} code={liveCode} photoUrl={photo || undefined} className="size-16 shrink-0 border border-line" />
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[11px] font-bold tracking-[0.06em] text-gold">{liveCode}</div>
                      <div className="truncate font-display text-[19px] font-semibold tracking-tight text-ink">{(values.fullName as string) || 'Worker name'}</div>
                      <div className="mt-0.5 truncate text-[11.5px] text-ink-2">{(values.trade as string) || 'Trade'} · {(values.contractor as string) || 'Contractor'} · {projectName}</div>
                    </div>
                    <Badge tone="info" dot>Draft · not yet submitted</Badge>
                  </div>

                  <div className="grid gap-4 xl:grid-cols-2">
                    <div><div className="eyebrow mb-2">ID card front</div><IdCardFront data={cardData} /></div>
                    <div><div className="eyebrow mb-2">ID card back</div><IdCardBack data={cardData} /></div>
                  </div>

                  <div className="grid gap-x-5 gap-y-2.5 rounded-2xl border border-line-soft p-4 sm:grid-cols-2">
                    {[
                      ['Worker ID', liveCode], ['Full name', (values.fullName as string) || '—'], ['Phone', (values.phone as string) || '—'], ['Blood group', (values.bloodGroup as string) || '—'],
                      ['Employer', (values.contractor as string) || '—'], ['Trade / level', `${(values.trade as string) || '—'} · ${(values.skillLevel as string) || '—'}`],
                      ['Government ID', `${(values.idType as string) || '—'} · ${(values.idNumber as string) || '—'}`], ['ID valid until', values.idValidUntil ? formatDate(values.idValidUntil as string) : '—'],
                      ['Induction planned', values.inductionDate ? `${formatDate(values.inductionDate as string)} ${(values.inductionTime as string) || ''}` : '—'], ['Induction trainer', (values.inductionTrainer as string) || '—'],
                      ['Emergency contact', (values.emergencyContact as string) || '—'], ['Project', projectName],
                    ].map(([label, value]) => (
                      <div key={label} className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2 last:border-0 sm:last:border-b sm:[&:nth-last-child(-n+2)]:border-0">
                        <span className="shrink-0 text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-ink-3">{label}</span>
                        <span className="min-w-0 truncate text-right text-[12px] font-semibold text-ink">{value}</span>
                      </div>
                    ))}
                  </div>

                  <Controller
                    control={control}
                    name="declaration"
                    render={({ field }) => (
                      <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors', field.value ? 'border-success/30 bg-success-soft/50' : 'border-line bg-surface-2/40')}>
                        <Checkbox checked={Boolean(field.value)} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} className="mt-0.5" />
                        <span className="text-[12px] leading-relaxed text-ink-2"><span className="font-bold text-ink">Declaration.</span> I confirm the details entered are accurate and the original documents were checked in the worker’s presence. I understand the worker will be saved as <span className="font-bold text-ink">Pending verification</span> and cannot enter site until an independent verifier completes identity verification and the site induction.</span>
                      </label>
                    )}
                  />
                  <FieldError message={errors.declaration?.message} />

                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gold-bright/25 bg-gold-soft px-3.5 py-3 text-[11.5px] leading-relaxed text-ink-2">
                    <Lock size={14} className="shrink-0 text-gold" />
                    <span>Once submitted, this form locks. The worker record enters the controlled verification workflow and the digital ID is marked provisional.</span>
                  </div>
                </div>
              )}
            </div>

            {/* Footer nav */}
            <footer className="flex flex-wrap items-center gap-2 border-t border-line-soft bg-surface-2/50 px-4 py-3.5 sm:px-6">
              <Button variant="ghost" size="sm" icon={<ArrowLeft size={13} />} onClick={back} disabled={step === 1}>Back</Button>
              <span className="ml-auto hidden text-[10.5px] text-ink-3 sm:inline">Step {step} of 8 · {draftInfo ? 'Draft saved on this device' : 'Draft not saved yet'}</span>
              {step < 8 ? (
                <Button variant="primary" size="sm" icon={<ArrowRight size={13} />} onClick={() => void next()}>Save &amp; continue</Button>
              ) : (
                <Button variant="primary" size="sm" icon={<Send size={13} />} onClick={() => void openConfirm()} disabled={readOnlyScope}>Review &amp; submit</Button>
              )}
            </footer>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[10.5px] text-ink-3">
            <span className="inline-flex items-center gap-1.5"><Sparkles size={12} className="text-gold" />Biggie can review records after submission.</span>
            <span className="inline-flex items-center gap-1.5"><HardHat size={12} />Workers must never be admitted on a Draft or Pending verification profile.</span>
          </div>
        </section>
      </div>

      {/* Confirmation dialog */}
      <Dialog open={confirmOpen} onOpenChange={(open) => { if (!open && !submitting) setConfirmOpen(false) }}>
        <DialogContent variant="center" className="max-w-md" aria-describedby="worker-confirm-desc">
          <DialogHeader>
            <DialogTitle>Submit worker for verification?</DialogTitle>
            <DialogDescription id="worker-confirm-desc">A real worker record will be created in {projectName} and moved from Draft to Pending verification.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <div className="rounded-xl border border-line bg-surface-2/60 p-3.5">
              <div className="flex items-center gap-3">
                <WorkerPortrait name={(values.fullName as string) || 'Worker'} code={liveCode} photoUrl={photo || undefined} className="size-12 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-bold text-ink">{(values.fullName as string) || 'Worker'}</div>
                  <div className="truncate font-mono text-[10.5px] font-semibold text-gold">{liveCode}</div>
                  <div className="truncate text-[10.5px] text-ink-3">{(values.trade as string) || 'Trade'} · {(values.contractor as string) || 'Contractor'}</div>
                </div>
              </div>
            </div>
            <div className="space-y-1.5 text-[11.5px] leading-relaxed text-ink-2">
              <div className="flex items-start gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />Worker saved with status <span className="font-bold text-ink">Pending verification</span> and evidence of identity and eligibility checks.</div>
              <div className="flex items-start gap-2"><Clock3 size={14} className="mt-0.5 shrink-0 text-warning" />Independent verification and induction sign-off are still required before gate access is granted.</div>
              <div className="flex items-start gap-2"><Lock size={14} className="mt-0.5 shrink-0 text-ink-3" />This registration form locks after submission.</div>
            </div>
            {submitError && (
              <div className="rounded-xl border border-critical/25 bg-critical-soft px-3.5 py-3 text-[11.5px] leading-relaxed text-critical" role="alert">
                <div className="font-bold">Submission did not complete</div>
                <div className="mt-0.5 text-ink-2">{submitError}</div>
                {createdDraft && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-[10.5px] text-ink-2">Draft {createdDraft.code} is saved. You can retry submission or open the draft record.</span>
                    <Button size="xs" variant="secondary" icon={<UserCheck size={11} />} onClick={() => { setConfirmOpen(false); openRecord({ id: createdDraft.id, type: 'worker', module: 'Workforce' }) }}>Open draft</Button>
                  </div>
                )}
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setConfirmOpen(false)} disabled={submitting}>Cancel</Button>
            <Button variant="primary" size="sm" loading={submitting} icon={<BadgeCheck size={14} />} onClick={() => void confirmSubmit()}>{submitError && createdDraft ? 'Retry submission' : 'Confirm & submit'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
