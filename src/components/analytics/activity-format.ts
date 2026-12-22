import type { AuditEvent } from '../../lib/types'
import { humanizeAction, roleLabel } from '../../lib/utils'

/* How the "recent activity" lists word an event, shared by the dashboard, the command centre and the
   department dashboards so the same step reads the same everywhere. */

/** Real documents keep their reference number in lists; other records lead with their name only. */
export const isDocumentType = (type?: string) => /permit|ncr|incident|gate_pass|^access$|^visitor$/.test(type ?? '')

/** Sign-ins, WhatsApp delivery and other system events belong in the audit log, not on a dashboard. */
export function isSiteActivity(event: AuditEvent) {
  if (event.source !== 'activity') return true
  if (!event.actorRole || event.actorRole === 'system' || /webhook|system/i.test(event.actorId)) return false
  if (/^(login|logout|sign_?in|sign_?out|session|password|token|whatsapp|email|user_|role_)/i.test(event.action)) return false
  return true
}

/** Past-tense wording for the common workflow steps; anything else falls back to the status change. */
const ACTION_SENTENCES: Record<string, string> = {
  submit_for_verification: 'sent {record} for verification', verify_worker: 'verified {record}', schedule_induction: 'scheduled the induction for {record}',
  complete_induction: 'completed the induction for {record}', suspend_worker: 'suspended {record}', reinstate_worker: 'reinstated {record}',
  submit_for_approval: 'sent {record} for approval', approve_permit: 'approved {record}', activate_permit: 'activated {record}', close_permit: 'closed {record}',
  assign_corrective_action: 'assigned a corrective action on {record}', verify_corrective_action: 'verified the corrective action on {record}',
  start_incident_review: 'started reviewing {record}', close_incident: 'closed {record}', complete_inspection: 'completed {record}',
  submit_record: 'submitted {record}', start_review: 'started reviewing {record}', approve_record: 'approved {record}', close_record: 'closed {record}', complete_record: 'completed {record}',
}

/** Who did it: "You" for the signed-in person, otherwise the role in words. */
export const activityActor = (event: AuditEvent, currentActorId?: string) => (currentActorId && event.actorId === currentActorId ? 'You' : roleLabel(event.actorRole))

/** One sentence for an event: "Safety Officer approved Hot work at Tower B." */
export function activitySentence(event: AuditEvent, actor: string) {
  const record = event.recordName || 'a record'
  const template = ACTION_SENTENCES[event.action]
  if (template) return `${actor} ${template.replace('{record}', record)}.`
  if (event.source !== 'activity' && event.fromStatus && event.toStatus) return `${actor} moved ${record} from ${event.fromStatus} to ${event.toStatus}.`
  // Other activity: the server's own note, without file sizes or internal IDs.
  const note = (event.reason || event.recordName || humanizeAction(event.action)).replace(/\s*\(\d+ bytes\)/g, '').replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '').trim()
  const attached = note.match(/^Copy .+ attached to (.+?)\.?$/i)
  if (attached) return `${actor} attached a copy to ${attached[1]}.`
  const stored = note.match(/^(.+) stored in the (.+?)\.?$/i)
  if (stored) return `${actor} stored ${stored[1]} in the ${stored[2]}.`
  const lead = /^[A-Z]{2}/.test(note) ? note : `${note.charAt(0).toLowerCase()}${note.slice(1)}`
  return `${actor}: ${lead}${/[.!?]$/.test(note) ? '' : '.'}`
}

/** "legal_document" → "Legal document"; module names that are already words pass through. */
export const moduleLabel = (module: string) => (/_/.test(module) ? `${module.charAt(0).toUpperCase()}${module.slice(1).replace(/_/g, ' ')}` : module)
