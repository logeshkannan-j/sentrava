/** Shape of GET /api/records/:id/workflow — the steps, procedure and next actions for one record. */

export type WorkflowTone = 'good' | 'bad' | 'neutral'
export type WorkflowStepStatus = 'done' | 'current' | 'upcoming' | 'skipped'

export interface WorkflowProcedure {
  do: string[]
  evidence: string[]
  who: string[]
}

export interface WorkflowStep {
  step: number
  status: WorkflowStepStatus
  optional: boolean
  label: string
  stateIds: string[]
  tone: WorkflowTone
  note: string
  procedure: WorkflowProcedure | null
  doneBy: { actorId: string; roleLabel: string; at: string; label: string } | null
}

export interface WorkflowStepField {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'date' | 'select' | string
  options: string[] | null
  required: boolean
  value: string | number
}

export interface WorkflowStepAction {
  action: string
  label: string
  to: string
  toLabel: string
  tone: 'primary' | 'danger' | 'neutral' | string
  hint: string
  evidence: Array<{ key: string; label: string }>
  reason: boolean
  reasonLabel: string
  fields: WorkflowStepField[]
  missing: string[]
  who: string[]
  allowed: boolean
  mine: boolean
  blocked: string | null
  /** 'step' actions use the step dialog; 'builtin' actions (permit, worker, gate pass) keep their own dialog. */
  kind: 'step' | 'builtin'
}

export interface WorkflowHistoryItem {
  id: string
  action: string
  label: string
  fromStatus: string
  fromLabel: string
  toStatus: string
  toLabel: string
  actorId: string
  roleLabel: string
  reason: string
  confirmations: string[]
  workerCode: string
  details: Array<{ key: string; label: string; value: string }>
  at: string
}

export interface RecordWorkflow {
  available: boolean
  type: string
  source?: 'catalog' | 'builtin'
  cycle?: boolean
  purpose?: string
  status: string
  current?: { id: string; label: string; step: number; end: boolean; tone: WorkflowTone; note: string } | null
  stepIndex?: number
  totalSteps?: number
  finished?: boolean
  notice?: string
  steps: WorkflowStep[]
  actions: WorkflowStepAction[]
  waitingFor?: string[]
  history: WorkflowHistoryItem[]
}
