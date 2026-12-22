import type { RecordRow } from './types'

export type PermitAnswer = '' | 'yes' | 'no' | 'na'
export type SignatureSlot = 'request' | 'check' | 'approve' | 'extension' | 'handback' | 'closure'
export type PermitEditScope = 'full' | 'checklist' | 'gas' | 'none'

export interface PermitChecklistItem {
  id: string
  section: string
  text: string
  mandatory: boolean
  answer: PermitAnswer
  remark: string
}

export interface PermitWorker { name: string; idNo: string }

export interface PermitIsolation {
  id: string
  point: string
  kind: string
  lockNo: string
  tagNo: string
  isolatedBy: string
  verified: boolean
}

export interface PermitGasTest {
  id: string
  at: string
  o2: number | null
  lel: number | null
  h2s: number | null
  co: number | null
  testedBy: string
}

export interface PermitData {
  validFromAt: string
  validToAt: string
  workers: PermitWorker[]
  equipment: string
  hazards: string[]
  hazardsOther: string
  precautions: string
  ppe: string[]
  ppeOther: string
  isolationRequired: boolean
  isolations: PermitIsolation[]
  gasTests: PermitGasTest[]
  typeFields: Record<string, string | string[]>
  emergencyContact: string
  safetyRemarks: string
}

export interface PermitTypeField {
  key: string
  label: string
  kind: 'text' | 'textarea' | 'select' | 'multi'
  options?: string[]
  placeholder?: string
  required?: boolean
}

export interface PermitTypeInfo {
  type: string
  title: string
  sourceForm: string
  gasTest: boolean
  isolation: boolean
  fields: PermitTypeField[]
  suggestedHazards: string[]
  suggestedPpe: string[]
}

export interface PermitSignature {
  id: string
  slot: SignatureSlot
  label: string
  boxRole: string
  signerId: string
  signerName: string
  signerRole: string
  signerRoleLabel: string
  method: 'drawn' | 'typed'
  image: string
  typedName: string
  statement: string
  detail: { previousValidToAt?: string; newValidToAt?: string; extensionNumber?: number; note?: string }
  contentHash: string
  fingerprint: string
  revision: number
  eventId: string
  signedAt: string
  voidedAt: string | null
  voidReason: string
}

export interface PermitStep {
  key: 'request' | 'check' | 'approve' | 'start' | 'handback' | 'closure'
  label: string
  who: string
  state: 'done' | 'current' | 'upcoming' | 'skipped' | 'paused'
  signer: { name: string; roleLabel: string; at: string; method: string } | null
}

export interface PermitNext {
  title: string
  who: string
  slot?: SignatureSlot
  action?: string
  byYou: boolean
  missing: string[]
  blocked: string
}

export interface PermitBanner {
  tone: 'warning' | 'critical' | 'neutral' | 'success'
  title: string
  detail: string
  at: string
}

export interface PermitSignCapability {
  slot: SignatureSlot
  action: string
  label: string
  allowed: boolean
  blocked: string
  missing: string[]
  reason: boolean
}

export interface PermitActionCapability {
  action: string
  to: string
  label: string
  reason: boolean
  evidence: Array<{ key: string; label: string }>
  blocked: string
}

export interface PermitHistoryEvent {
  id: string
  action: string
  fromStatus: string
  toStatus: string
  actorId: string
  actorRole: string
  reason: string
  evidence: Record<string, unknown>
  createdAt: string
  label: string
  actorName: string
  actorRoleLabel: string
}

export interface GasLimit { label: string; unit: string; min?: number; max?: number }
export type GasKey = 'o2' | 'lel' | 'h2s' | 'co'

export interface PermitChecklistSource {
  kind: 'built-in' | 'company'
  mode?: 'merge' | 'replace'
  sourceName?: string
  sourceForm?: string
  updatedAt?: string
  updatedByName?: string
}

export interface PermitPayload {
  record: RecordRow
  document: {
    permitType: string
    data: PermitData
    checklist: PermitChecklistItem[]
    checklistSource: PermitChecklistSource
    revision: number
    createdAt: string
    updatedAt: string
  }
  type: PermitTypeInfo
  signatures: PermitSignature[]
  voided: PermitSignature[]
  contentHash: string
  fingerprint: string
  progress: { status: string; stage: string; steps: PermitStep[]; next: PermitNext; banner: PermitBanner | null }
  can: { edit: PermitEditScope; sign: PermitSignCapability[]; actions: PermitActionCapability[]; manageChecklists: boolean; note: string }
  history: PermitHistoryEvent[]
  org: { name: string; timeZone: string }
  project: { id: string; code: string; name: string; client: string; location: string } | null
  catalog: {
    types: Array<{ type: string; title: string }>
    hazards: string[]
    ppe: string[]
    isolationKinds: string[]
    gasLimits: Record<GasKey, GasLimit>
    riskLevels: string[]
    slots: Record<SignatureSlot, { label: string; role: string; statement: string; roles: string[] }>
    limits: { maxValidityHours: number; maxExtensions: number; maxExtensionHours: number; earlyStartMinutes: number; maxSignatureBytes: number }
  }
}

export interface PermitRecordInput {
  name: string
  location: string
  description: string
  owner: string
  workParty: string
  risk: string
  permitType: string
}

export interface PermitSaveInput {
  expectedVersion: number
  record?: Partial<PermitRecordInput>
  data?: Partial<PermitData>
  checklist?: Array<{ id: string; answer: PermitAnswer; remark: string }>
}

export interface PermitSignInput {
  slot: SignatureSlot
  expectedVersion: number
  method: 'drawn' | 'typed'
  image?: string
  typedName?: string
  reason?: string
  newValidToAt?: string
}

export interface PermitActionInput {
  action: string
  expectedVersion: number
  reason?: string
  evidence?: Record<string, boolean>
}

export interface ChecklistItemInput { section: string; text: string; mandatory: boolean }

export interface PermitChecklistTemplate {
  type: string
  title: string
  sourceForm: string
  builtInCount: number
  company: { mode: 'merge' | 'replace'; sourceName: string; itemCount: number; updatedAt: string; updatedByName: string } | null
  items: ChecklistItemInput[]
  mandatoryCount: number
}
