import type { PermitChecklistItem, PermitData, PermitEditScope, PermitPayload, PermitRecordInput, PermitSaveInput } from './permit-types'

export interface PermitDraft {
  record: PermitRecordInput
  data: PermitData
  checklist: PermitChecklistItem[]
}

export function draftFromPermit(permit: PermitPayload): PermitDraft {
  const meta = permit.record.meta ?? {}
  const data = permit.document.data
  return {
    record: {
      name: permit.record.name ?? '', location: permit.record.location ?? '', description: permit.record.description ?? '', owner: permit.record.owner ?? '',
      workParty: typeof meta.workParty === 'string' ? meta.workParty : '', risk: typeof meta.risk === 'string' ? meta.risk : '',
      permitType: permit.document.permitType,
    },
    data: {
      ...data,
      workers: data.workers.map((worker) => ({ ...worker })),
      hazards: [...data.hazards],
      ppe: [...data.ppe],
      isolations: data.isolations.map((point) => ({ ...point })),
      gasTests: data.gasTests.map((reading) => ({ ...reading })),
      typeFields: { ...data.typeFields },
    },
    checklist: permit.document.checklist.map((item) => ({ ...item })),
  }
}

/** Only the parts this person may change are sent, so the server never has to guess. */
export function buildSavePayload(permit: PermitPayload, draft: PermitDraft, scope: PermitEditScope): PermitSaveInput | null {
  const base = { expectedVersion: permit.record.version }
  const answers = draft.checklist.map(({ id, answer, remark }) => ({ id, answer, remark }))
  const data = draft.data
  if (scope === 'full') {
    const typeChanged = draft.record.permitType !== permit.document.permitType
    return { ...base, record: draft.record, data, ...(typeChanged ? {} : { checklist: answers }) }
  }
  if (scope === 'checklist') {
    return {
      ...base,
      data: {
        hazards: data.hazards, hazardsOther: data.hazardsOther, precautions: data.precautions, ppe: data.ppe, ppeOther: data.ppeOther,
        isolationRequired: data.isolationRequired, isolations: data.isolations, gasTests: data.gasTests, safetyRemarks: data.safetyRemarks,
      },
      checklist: answers,
    }
  }
  if (scope === 'gas') return { ...base, data: { gasTests: data.gasTests } }
  return null
}

export function lockedMessage(permit: PermitPayload): string {
  if (permit.can.note) return permit.can.note
  const status = permit.progress.status
  if (['Closed', 'Cancelled', 'Expired'].includes(status)) return 'This permit is finished, so it cannot be changed.'
  if (status === 'Draft') return 'Only the permit receiver, a site supervisor or the safety team can fill in this permit.'
  if (status === 'Submitted') return 'The details are locked because the request is signed. The safety officer can still complete the checklist.'
  return 'This permit is signed and locked. To change it, the safety officer or issuer must send it back.'
}
