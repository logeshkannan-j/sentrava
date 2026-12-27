// Deterministic safety-intelligence helpers for Biggie's agent tools. They only use the records and
// knowledge the caller already loaded for the person's role, so every fact, figure and reference in a
// tool result comes from the project's own data or SANTRA's safety knowledge base.
import { bestTopic, checklistFor, permitTypeIn, searchKnowledge, SOURCE_COMPANY } from './biggie-knowledge.mjs'
import { addDays, daysBetween, detailPairs, isFinished, isOverdue, labelOf } from './biggie-records.mjs'

const HIGH_RISK = new Set(['critical', 'high'])
const LIVE_PERMIT = new Set(['approved', 'active', 'expiring'])
const WAITING_PERMIT = new Set(['submitted', 'pending approval', 'safety checked'])
const PRIORITY_RANK = { Critical: 4, High: 3, Medium: 2, Low: 1 }
const ACTION_REGISTERS = new Set(['ncr', 'capa', 'corrective_action'])
// Registers that describe work or things on site: only these give physical hotspot areas.
const SITE_REGISTERS = new Set([
  'observation', 'permit', 'incident', 'near_miss', 'ncr', 'inspection', 'jsa', 'lifting', 'scaffolding', 'excavation',
  'electrical', 'access', 'ppe', 'vehicle', 'equipment', 'material', 'emergency', 'environment', 'ticket',
])
const TOOLBOX_WORDS = /\b(?:toolbox\s+talks?|toolbox|tbt|talk|briefing|pre-?start|short\s+talk)\b/gi

const lower = (value) => String(value ?? '').trim().toLowerCase()
const dayOf = (record) => String(record?.date ?? '').slice(0, 10)
const priorityRank = (record) => PRIORITY_RANK[record?.priority] ?? 0
const isHighRisk = (record) => HIGH_RISK.has(lower(record?.priority)) || HIGH_RISK.has(lower(record?.meta?.risk))
const pluralDays = (days) => `${days} ${days === 1 ? 'day' : 'days'}`

const compact = (record) => ({
  code: record.code, register: labelOf(record.type), title: record.name, status: record.status,
  priority: record.priority, owner: record.owner, due: record.date,
  ...(record.location ? { location: record.location } : {}),
})

/** The main place a record names ("Zone C · Sump 2" → "Zone C", "Level 18" → "Level 18"). */
export function areaKeyOf(location) {
  const text = String(location ?? '').trim()
  if (!text) return ''
  const match = text.match(/\b(?:zone|block|level|deck|gate|tower|shaft|pier|bay)\s*[a-z0-9]+/i)
  if (match) return match[0].replace(/\s+/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase())
  return text.split(/[·,;/|]/)[0].replace(/\s+/g, ' ').trim().slice(0, 40)
}

/**
 * A prioritised risk picture of the records this person may see: overdue and high-risk items, permit
 * exposure (waiting, expiring, past validity), hotspot areas, owner load, upcoming dates and a watchlist
 * with a deterministic next step for each item.
 */
export function riskIntel({ records = [], today, projectName = '', canView = () => true, dashboard = null, limit = 8 } = {}) {
  const day = String(today ?? '').slice(0, 10) || new Date().toISOString().slice(0, 10)
  const horizon = addDays(day, 7)
  const rows = (Array.isArray(records) ? records : []).filter((record) => record && record.type && canView(record.type))
  const outstanding = rows.filter((record) => !isFinished(record))
  const overdue = rows
    .filter((record) => isOverdue(record, day))
    .sort((left, right) => priorityRank(right) - priorityRank(left) || dayOf(left).localeCompare(dayOf(right)) || String(left.code).localeCompare(String(right.code)))
  const highRiskOpen = outstanding.filter(isHighRisk)
  const permits = rows.filter((record) => record.type === 'permit')
  const live = (record) => LIVE_PERMIT.has(lower(record.status))
  const waiting = (record) => WAITING_PERMIT.has(lower(record.status))
  const permitPending = permits.filter(waiting)
  const permitExpiring = permits
    .filter((record) => live(record) && dayOf(record) >= day && dayOf(record) <= horizon)
    .sort((left, right) => dayOf(left).localeCompare(dayOf(right)))
  const permitPast = permits
    .filter((record) => live(record) && dayOf(record) && dayOf(record) < day)
    .sort((left, right) => dayOf(left).localeCompare(dayOf(right)))

  const openByRegister = {}
  for (const record of outstanding) {
    const label = labelOf(record.type)
    openByRegister[label] = (openByRegister[label] ?? 0) + 1
  }

  const areas = new Map()
  const projectKey = lower(projectName)
  for (const record of outstanding) {
    if (!SITE_REGISTERS.has(record.type)) continue
    const area = areaKeyOf(record.location)
    if (!area || lower(area) === projectKey || lower(area) === 'all zones') continue
    const entry = areas.get(area) ?? { area, open: 0, overdue: 0, highRisk: 0, codes: [] }
    entry.open += 1
    if (isOverdue(record, day)) entry.overdue += 1
    if (isHighRisk(record)) entry.highRisk += 1
    if (entry.codes.length < 5) entry.codes.push(record.code)
    areas.set(area, entry)
  }
  const hotspots = [...areas.values()]
    .sort((left, right) => (right.highRisk * 3 + right.overdue * 2 + right.open) - (left.highRisk * 3 + left.overdue * 2 + left.open) || right.open - left.open || left.area.localeCompare(right.area))
    .slice(0, 5)

  const owners = new Map()
  for (const record of outstanding) {
    const owner = String(record.owner ?? '').trim() || 'Unassigned'
    const entry = owners.get(owner) ?? { owner, open: 0, overdue: 0, highRisk: 0 }
    entry.open += 1
    if (isOverdue(record, day)) entry.overdue += 1
    if (isHighRisk(record)) entry.highRisk += 1
    owners.set(owner, entry)
  }
  const ownerLoad = [...owners.values()]
    .sort((left, right) => (right.overdue * 2 + right.highRisk * 2 + right.open) - (left.overdue * 2 + left.highRisk * 2 + left.open) || left.owner.localeCompare(right.owner))
    .slice(0, 5)

  const upcomingNext7Days = outstanding
    .filter((record) => {
      const due = dayOf(record)
      return record.type !== 'permit' && due > day && due <= horizon
    })
    .sort((left, right) => dayOf(left).localeCompare(dayOf(right)) || priorityRank(right) - priorityRank(left))
    .slice(0, limit)
    .map((record) => ({ ...compact(record), inDays: daysBetween(day, dayOf(record)) }))

  const candidates = []
  for (const record of rows) {
    if (isFinished(record)) continue
    let score = priorityRank(record) * 8
    const reasons = []
    let action = ''
    const due = dayOf(record)
    if (record.type === 'permit') {
      if (live(record) && due && due < day) {
        score += 80
        reasons.push(`past its valid-until date (${due}) while still ${record.status}`)
        action = lower(record.status) === 'approved'
          ? 'Cancel it if work never started, and raise a new permit if the work is still needed.'
          : 'Stop work, hand it back and close it, and raise a new permit if the work is still needed.'
      } else if (waiting(record)) {
        score += 35 + (due && due < day ? 20 : 0)
        reasons.push(`waiting for approval (${record.status})${due && due < day ? ` and its date (${due}) has passed` : ''}`)
        action = 'Complete the safety check and approval before work starts.'
      } else if (live(record) && due && due <= horizon) {
        score += 30
        reasons.push(due === day ? `expires today (${due})` : `expires within 7 days (${due})`)
        action = 'Plan the hand-back and closure, or an extension, before it runs out.'
      } else if (lower(record.status) === 'expired') {
        score += 45
        reasons.push('marked Expired but not closed')
        action = 'Check the area, then close it or raise a new permit if work continues.'
      } else if (lower(record.status) === 'suspended') {
        score += 40
        reasons.push('suspended')
        action = 'Recheck the conditions and resume, or close the permit.'
      } else if (lower(record.status) === 'draft' && due && due < day) {
        score += 20
        reasons.push(`still a draft past its date (${due})`)
        action = 'Send it for safety check if work is still planned, or cancel it.'
      }
    } else if (isOverdue(record, day)) {
      const daysLate = daysBetween(due, day)
      score += 40 + Math.min(30, daysLate)
      reasons.push(`past due ${pluralDays(daysLate)}`)
      if (record.type === 'incident') action = record.status === 'Open' ? 'Start the investigation and confirm immediate controls.' : 'Record the root cause and corrective actions, then close it.'
      else if (ACTION_REGISTERS.has(record.type)) action = 'Agree a new date with the owner or finish the corrective action.'
      else action = 'Chase the owner to fix and verify it, or agree a new date.'
    } else if (isHighRisk(record)) {
      score += 25
      reasons.push(`high-risk item open (${record.status})`)
      action = 'Review the controls and close it out.'
    } else if (due && due >= day && due <= horizon) {
      score += 10
      reasons.push(due === day ? 'due today' : `due within 7 days (${due})`)
      action = 'Check progress before the due date.'
    }
    if (record.type !== 'permit' && lower(record.status) === 'tagged unsafe') {
      score += 30
      reasons.push('tagged unsafe')
      if (!action) action = 'Keep it out of use until it is repaired and re-inspected.'
    }
    if (!reasons.length) continue
    candidates.push({ ...compact(record), why: reasons.join('; '), action, score })
  }
  candidates.sort((left, right) => right.score - left.score || String(left.code).localeCompare(String(right.code)))
  const watchlist = candidates.slice(0, limit).map(({ score: _score, ...item }) => item)

  // Watchlist and permit exposure come first: a small local model's tool result is clipped to its first
  // few thousand characters, and these are what the answer is built from.
  return {
    project: projectName,
    date: day,
    totals: {
      records: rows.length, open: outstanding.length, overdue: overdue.length,
      overdueHighRisk: overdue.filter(isHighRisk).length, highRiskOpen: highRiskOpen.length,
    },
    watchlist,
    permits: {
      pendingApproval: permitPending.slice(0, limit).map(compact),
      expiringWithin7Days: permitExpiring.slice(0, limit).map(compact),
      pastValidityLive: permitPast.slice(0, limit).map(compact),
    },
    hotspots,
    overdue: {
      total: overdue.length, highRisk: overdue.filter(isHighRisk).length,
      oldestDays: overdue.length ? Math.max(...overdue.map((record) => daysBetween(dayOf(record), day))) : 0,
      items: overdue.slice(0, limit).map((record) => ({ ...compact(record), daysOverdue: daysBetween(dayOf(record), day) })),
    },
    upcomingNext7Days,
    owners: ownerLoad,
    openByRegister,
    ...(dashboard?.stats ? { compliance: { percent: dashboard.stats.compliance ?? null, target: dashboard.stats.complianceTarget ?? null } } : {}),
  }
}

/** A ready-to-deliver toolbox talk built from the matching SANTRA safety topic and company checklist. */
export function toolboxTalkFor(query) {
  const raw = String(query ?? '').trim()
  if (!raw) return { error: 'topic is required.' }
  const focus = raw.replace(TOOLBOX_WORDS, ' ').replace(/\s+/g, ' ').trim()
  const hit = (focus ? bestTopic(focus, { minScore: 4 }) : null) ?? bestTopic(raw, { minScore: 4 })
  if (!hit?.topic) {
    const suggestions = searchKnowledge(focus || raw, { kinds: ['guidance'], limit: 3 }).map((item) => item.title)
    return { error: 'No safety topic matches that subject.', ...(suggestions.length ? { suggestions } : {}) }
  }
  const topic = hit.topic
  const checklist = topic.permitType ? checklistFor(topic.permitType) : null
  return {
    kind: 'toolbox_talk', title: `Toolbox talk: ${topic.title}`, topic: topic.title, topicId: topic.id, source: topic.source,
    whyItMatters: topic.summary,
    beforeStart: (topic.before ?? []).slice(0, 5),
    keyControls: (topic.controls ?? []).slice(0, 5),
    stopWorkIf: (topic.stopWork ?? []).slice(0, 5),
    ppe: topic.ppe ?? [],
    ...(topic.permitType ? { permit: topic.permitType } : {}),
    ...(topic.permitNote ? { permitNote: topic.permitNote } : {}),
    ...(topic.formula ? { formula: topic.formula } : {}),
    ...(checklist ? {
      checklist: {
        form: checklist.form, source: SOURCE_COMPANY, hazards: checklist.hazards, ppe: checklist.ppe,
        required: checklist.items.filter((item) => item.mandatory).map((item) => item.text).slice(0, 8),
      },
    } : {}),
    discussion: [
      'Which of these controls is missing in our work area today?',
      'What would make you stop this job?',
      'Who is responsible for each control, and where is the permit displayed?',
    ],
  }
}

/** One permit reviewed against its status, date, company permit checklist and safety guidance. */
export function permitReview(record, { today } = {}) {
  if (!record || record.type !== 'permit') return { error: 'Not a permit record.' }
  const day = String(today ?? '').slice(0, 10) || new Date().toISOString().slice(0, 10)
  const meta = record.meta ?? {}
  const text = [meta.permitType, record.name, record.description, meta.workType, meta.category]
    .filter((value) => typeof value === 'string' && value.trim()).join(' ')
  const permitType = permitTypeIn(text)
  const checklist = permitType ? checklistFor(permitType) : null
  const hit = bestTopic(text, { minScore: 3.5, prefer: permitType ? { permitType } : {} })
  const topic = hit?.topic ?? null
  const status = lower(record.status)
  const due = dayOf(record)
  const live = LIVE_PERMIT.has(status)
  const waiting = WAITING_PERMIT.has(status)
  const overdue = isOverdue(record, day)
  const daysOverdue = overdue && due ? daysBetween(due, day) : 0
  const expiringSoon = live && Boolean(due) && due >= day && due <= addDays(day, 7)
  const pastValidity = live && Boolean(due) && due < day
  const notes = []
  if (pastValidity) notes.push(`Past its valid-until date (${due}) while still ${record.status}. Work must stop; hand it back and close it, or cancel it if work never started.`)
  if (expiringSoon) notes.push(`Expires within 7 days (${due}). Plan the hand-back and closure, or an extension before it runs out.`)
  if (waiting) notes.push(`Waiting for approval (${record.status}). Work cannot start until it is safety-checked and approved.`)
  if (overdue && !pastValidity) notes.push(`Past its date (${due}) and not finished.`)
  if (status === 'expired') notes.push('Marked Expired but not closed. Check the area, then close it or raise a new permit if work continues.')
  if (status === 'suspended') notes.push('Suspended. Work stays stopped until the conditions are rechecked and the issuer resumes it, or it is closed.')
  if (status === 'draft' && due && due < day) notes.push(`Still a draft past its date (${due}). Send it for safety check if the work is still planned, or cancel it.`)
  if (!notes.length) notes.push('No status or date warning from the recorded values.')
  const details = detailPairs(record, 12)
  return {
    permit: { ...compact(record), ...(details.length ? { details } : {}) },
    permitType: permitType || null,
    statusCheck: { overdue, ...(daysOverdue ? { daysOverdue } : {}), waitingForApproval: waiting, expiringSoon, pastValidity, notes },
    ...(checklist ? {
      checklist: {
        form: checklist.form, source: SOURCE_COMPANY, hazards: checklist.hazards, ppe: checklist.ppe,
        required: checklist.items.filter((item) => item.mandatory).map((item) => item.text).slice(0, 10),
      },
    } : {}),
    ...(topic ? {
      guidance: {
        kind: 'guidance', title: topic.title, source: topic.source, summary: topic.summary,
        before: (topic.before ?? []).slice(0, 4), controls: (topic.controls ?? []).slice(0, 4),
        stopWork: (topic.stopWork ?? []).slice(0, 4), ppe: topic.ppe ?? [],
        ...(topic.permitType ? { permit: topic.permitType } : {}), ...(topic.permitNote ? { permitNote: topic.permitNote } : {}),
      },
    } : {}),
    ...(!permitType && !topic ? { note: 'No company permit type matched the record title or description; use search_guidance for the task.' } : {}),
  }
}
