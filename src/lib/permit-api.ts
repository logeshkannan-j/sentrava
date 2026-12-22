import { request } from './api'
import type {
  ChecklistItemInput, PermitActionInput, PermitChecklistTemplate, PermitPayload, PermitSaveInput, PermitSignInput,
} from './permit-types'

const permitPath = (id: string, part = '') => `/permits/${encodeURIComponent(id)}${part ? `/${part}` : ''}`

export const getPermit = (id: string, signal?: AbortSignal) =>
  request<{ permit: PermitPayload }>(permitPath(id), { signal }).then((result) => result.permit)

export const savePermitDocument = (id: string, input: PermitSaveInput) =>
  request<{ ok: true; permit: PermitPayload }>(permitPath(id, 'document'), { method: 'PUT', body: JSON.stringify(input) })

export const signPermit = (id: string, input: PermitSignInput) =>
  request<{ ok: true; signatureId: string; permit: PermitPayload }>(permitPath(id, 'sign'), { method: 'POST', body: JSON.stringify(input) })

export const runPermitAction = (id: string, input: PermitActionInput) =>
  request<{ ok: true; permit: PermitPayload }>(permitPath(id, 'actions'), { method: 'POST', body: JSON.stringify(input) })

export const getPermitChecklists = (signal?: AbortSignal) =>
  request<{ templates: PermitChecklistTemplate[]; canManage: boolean }>('/permit-checklists', { signal })

export const savePermitChecklist = (type: string, input: { mode: 'merge' | 'replace'; items: ChecklistItemInput[]; sourceName: string }) =>
  request<{ ok: true; added: number; skipped: number; total: number; template: PermitChecklistTemplate }>(
    `/permit-checklists/${encodeURIComponent(type)}`, { method: 'PUT', body: JSON.stringify(input) },
  )

export const resetPermitChecklist = (type: string) =>
  request<{ ok: true; removed: boolean; template: PermitChecklistTemplate }>(`/permit-checklists/${encodeURIComponent(type)}`, { method: 'DELETE' })
