// Record helpers for Biggie: which register a question is about, the filters it asks for (status, person, area,
// period, due date, age), dates, and how a record is written in an answer. Pure functions over the records the
// route already loaded for the caller's role — nothing here reads the database.
import { registers } from './registers.mjs'
import { normaliseText, wordsOf } from './biggie-knowledge.mjs'
import { siteDay } from './site-time.mjs'

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// ---------- Which register ----------

// Common register names and abbreviations people actually type in chat, in addition to the
// catalog labels. Only consulted when no catalog label or record reference matched the message.
const REGISTER_FOCUS_ALIASES = {
  permit: ['permit', 'permits', 'ptw'],
  inspection: ['inspection', 'inspections'],
  audit: ['audit', 'audits'],
  observation: ['obs'],
  jsa: ['jsa', 'hira'],
  lifting: ['lifting', 'lift plan', 'lift plans'],
  scaffolding: ['scaffolding', 'scaffold', 'scaffolds'],
  emergency: ['emergency', 'emergencies'],
  environment: ['environment', 'environmental'],
  dlr: ['dlr'],
  tpi: ['tpi'],
  employee: ['employee', 'employees'],
  medical_fitness: ['medical', 'medical fitness'],
  leave: ['leaves'],
  deployment: ['deployment', 'deployments'],
  tower_crane: ['crane', 'cranes', 'tower crane', 'crane inspection', 'crane inspections', 'tower crane inspection', 'tower crane inspections'],
  hoist: ['hoist', 'hoists'],
  calibration: ['calibration'],
  earthing: ['earthing', 'grounding'],
  loto: ['loto', 'lockout tagout', 'lock out tagout'],
  fire_extinguisher: ['fire extinguisher', 'fire extinguishers'],
  fire_equipment: ['fire equipment'],
  toolbox_talk: ['toolbox talk', 'toolbox talks', 'tbt'],
  near_miss: ['near miss', 'near misses'],
  unsafe_act: ['unsafe act', 'unsafe acts'],
  unsafe_condition: ['unsafe condition', 'unsafe conditions'],
  mock_drill: ['mock drill', 'mock drills'],
  purchase_request: ['purchase', 'purchases', 'purchase request', 'purchase requests'],
  vendor: ['vendor', 'vendors'],
  corrective_action: ['corrective action', 'corrective actions'],
  quality_audit: ['quality audit', 'quality audits'],
  safety_committee: ['safety committee'],
  safety_statistics: ['safety statistics', 'safety stats'],
}

/** The register a message names in English: catalog labels and record references first, then common shorthand. */
export function detectRegisterFocus(message) {
  const lower = message.toLowerCase()
  let best = null
  // Catalog labels and record references are the strongest signal: a message about
  // "employee leave requests" is a Leave query, not an Employee Master query.
  for (const [type, register] of Object.entries(registers)) {
    const label = register.label.toLowerCase()
    if (label.length >= 4 && lower.includes(label) && (!best || label.length > best.length)) best = { type, length: label.length }
    const codePattern = new RegExp(`\\b${escapeRegex(register.prefix)}-\\d{4}-\\d+\\b`, 'i')
    if (codePattern.test(message) && (!best || label.length + 1 > best.length)) best = { type, length: label.length + 1 }
  }
  if (best) return best.type
  // Natural shorthand such as "permits", "inspections" or "crane".
  for (const [type, aliases] of Object.entries(REGISTER_FOCUS_ALIASES)) {
    if (!registers[type]) continue
    for (const alias of aliases) {
      if (alias.length < 3) continue
      if (new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i').test(lower) && (!best || alias.length > best.length)) best = { type, length: alias.length }
    }
  }
  return best?.type ?? null
}

// Register names in Tamil script and in Tanglish (and a few short English ones the label match cannot see, such as
// "NCR"), used when the English detector finds nothing.
const OTHER_LANGUAGE_REGISTERS = [
  ['permit', /அனுமதி|பர்மிட்|\bpermit(u|a)?\b/i],
  ['observation', /கவனிப்பு|அவதானிப்பு|ஆப்சர்வேஷன்/i],
  ['incident', /சம்பவ|விபத்து|\bvibathu\b|\bvibatthu\b|\baccident/i],
  ['near_miss', /நூலிழை|near ?miss/i],
  ['ncr', /\bncrs?\b|non[- ]?conformances?|என்சிஆர்|இணக்கமின்மை/i],
  ['inspection', /ஆய்வு|இன்ஸ்பெக்ஷன்/i],
  ['worker', /பணியாளர்|தொழிலாளர்|வேலையாட்கள்|தொழிலாளி|\bvelai aal|\bworkers?\b|\blabou?rs?\b/i],
  ['scaffolding', /சாரம்|ஸ்காஃபோல்ட்|\bsaaram\b/i],
  ['tower_crane', /கிரேன்/i],
  ['training', /\btrainings?\b|பயிற்சி|\bpayirchi\b/i],
  ['induction', /இண்டக்ஷன்|அறிமுகப் பயிற்சி|\binduction\b/i],
  ['visitor', /பார்வையாளர்|விருந்தினர்|\bvisitors?\b/i],
  ['vehicle', /வாகன|\bvaganam\b|\bvehicles?\b/i],
  ['fire_extinguisher', /தீயணைப்பான்|தீ அணைப்பான்/i],
  ['environment', /சுற்றுச்சூழல்/i],
  ['equipment', /உபகரண|இயந்திர|\bequipments?\b|\bmachines?\b/i],
  ['ppe', /\bppe\b|பாதுகாப்பு உடை|பாதுகாப்பு சாதன/i],
  ['contractor', /ஒப்பந்ததாரர்|காண்ட்ராக்டர்|\bcontractors?\b/i],
  ['risk_assessment', /இடர் மதிப்பீடு|risk assessment/i],
  ['toolbox_talk', /டூல்பாக்ஸ்|tool ?box/i],
]

// Registers named by everyday words ("the project", "a report", "a message"): a question names one of these only
// when it is plainly about the register itself, so callers can ask for them to be skipped.
export const GENERIC_REGISTERS = new Set(['project', 'report', 'message', 'document', 'integration', 'leave', 'facility', 'asset', 'transport'])

/**
 * The register a message names in English, Tamil or Tanglish, or null. With `generic: false`, registers named by
 * everyday words are skipped in favour of a more specific one ("non-conformance report" is an NCR question).
 */
export function registerInText(message, { generic = true } = {}) {
  const english = detectRegisterFocus(message)
  if (english && (generic || !GENERIC_REGISTERS.has(english))) return english
  for (const [type, pattern] of OTHER_LANGUAGE_REGISTERS) if (registers[type] && pattern.test(message)) return type
  return generic ? english : null
}

// ---------- Pages ----------

const NAV_FOR_TYPE = {
  project: 'projects', permit: 'permits', inspection: 'inspections', observation: 'observations', incident: 'incidents', worker: 'workforce',
  access: 'access-control', visitor: 'visitors', vehicle: 'vehicles', material: 'materials', activity: 'site-activities', equipment: 'equipment',
  report: 'reports', risk_assessment: 'risk-assessments', jsa: 'jsa', ncr: 'ncr', ppe: 'ppe', lifting: 'lifting', scaffolding: 'scaffolding',
  emergency: 'emergency', environment: 'environment', induction: 'induction', training: 'training', attendance: 'attendance', dlr: 'dpr',
  contractor: 'contractors', document: 'document-intelligence', ticket: 'support-tickets', audit: 'audits', integration: 'integrations',
}
const TYPE_FOR_PAGE = {
  ...Object.fromEntries(Object.entries(NAV_FOR_TYPE).map(([type, key]) => [key, type])),
  'identity-verification': 'worker', 'worker-registration': 'worker', 'worker-entry': 'worker', 'id-cards': 'worker', 'id-card-control': 'worker',
  'induction-documents': 'induction', 'permit-checklists': 'permit', 'gate-dashboard': 'access',
}

/** Page key in the app for a register's own list, or null when it has none. */
export function navKeyFor(type) {
  if (NAV_FOR_TYPE[type]) return NAV_FOR_TYPE[type]
  return registers[type]?.nav ? type.replace(/_/g, '-') : null
}

/** The register a page of the app shows, or null for pages that are not one register. */
export function pageType(page) {
  if (typeof page !== 'string' || !page) return null
  if (TYPE_FOR_PAGE[page]) return TYPE_FOR_PAGE[page]
  const type = page.replace(/-/g, '_')
  return registers[type]?.nav ? type : null
}

// ---------- Dates ----------

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTHS_TA = ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்']

/** The site's day for a moment (the organization's time zone), not the UTC date. */
export const isoDay = (date) => siteDay(date)
export function addDays(day, count) {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000)
export function monthLabel(key, lang = 'en') {
  const [year, month] = String(key).split('-').map(Number)
  if (!year || !month) return String(key)
  return `${(lang === 'ta' ? MONTHS_TA : MONTHS_EN)[month - 1]} ${year}`
}
export function previousMonth(key) {
  const [year, month] = key.split('-').map(Number)
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`
}
/** "22 Dec" for a date in the current year, "22 Dec 2025" otherwise. */
export function shortDate(day, today) {
  const date = new Date(`${String(day).slice(0, 10)}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime())) return String(day ?? '')
  const text = `${date.getUTCDate()} ${MONTHS_EN[date.getUTCMonth()].slice(0, 3)}`
  return String(day).slice(0, 4) === String(today).slice(0, 4) ? text : `${text} ${date.getUTCFullYear()}`
}

/**
 * The time span a question names, as { from, to, label, key } with inclusive YYYY-MM-DD bounds, or null.
 * "this month", "last month", "this week", "last week", "today", "yesterday", "last 7 days", a month name.
 */
export function periodIn(text, today) {
  const lower = normaliseText(text)
  const month = today.slice(0, 7)
  const monthSpan = (key, label) => ({ key, from: `${key}-01`, to: addDays(`${nextMonth(key)}-01`, -1), label })
  if (/\b(last|previous|past) month\b|போன மாதம்|கடந்த மாதம்|pona maasam|pona masam|last month/.test(lower)) return { ...monthSpan(previousMonth(month), 'last month'), kind: 'month' }
  if (/\bthis month\b|\bthe month\b|இந்த மாதம்|indha maasam|intha maasam|this masam/.test(lower)) return { ...monthSpan(month, 'this month'), kind: 'month' }
  const days = lower.match(/\b(?:last|past|previous)\s+(\d{1,3})\s+days?\b/)
  if (days) {
    const count = Math.max(1, Math.min(365, Number(days[1])))
    return { key: `last-${count}`, from: addDays(today, -(count - 1)), to: today, label: `the last ${count} days`, kind: 'days' }
  }
  if (/\b(last|previous|past) week\b|போன வாரம்|pona vaaram/.test(lower)) {
    const start = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) - 7)
    return { key: `week-${start}`, from: start, to: addDays(start, 6), label: 'last week', kind: 'week' }
  }
  if (/\bthis week\b|இந்த வாரம்|indha vaaram/.test(lower)) {
    const start = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
    return { key: `week-${start}`, from: start, to: addDays(start, 6), label: 'this week', kind: 'week' }
  }
  if (/\byesterday\b|நேற்று|netru|nethu/.test(lower)) { const day = addDays(today, -1); return { key: day, from: day, to: day, label: 'yesterday', kind: 'day' } }
  if (/\btomorrow\b|நாளை|naalai|naale|nalaiku/.test(lower)) { const day = addDays(today, 1); return { key: day, from: day, to: day, label: 'tomorrow', kind: 'day' } }
  if (/\btoday\b|இன்று|இன்றைய|indru|inniki|innaiku|innikku/.test(lower)) return { key: today, from: today, to: today, label: 'today', kind: 'day' }
  const named = MONTHS_EN.findIndex((name) => new RegExp(`\\b(in|for|during|of)\\s+${name}\\b|\\b${name}\\s+20\\d\\d\\b`, 'i').test(text))
  if (named >= 0) {
    const yearMatch = text.match(new RegExp(`${MONTHS_EN[named]}\\s+(20\\d\\d)`, 'i'))
    let year = Number(yearMatch?.[1] ?? today.slice(0, 4))
    if (!yearMatch && named + 1 > Number(today.slice(5, 7))) year -= 1
    const key = `${year}-${String(named + 1).padStart(2, '0')}`
    return { ...monthSpan(key, monthLabel(key)), kind: 'month' }
  }
  return null
}
function nextMonth(key) {
  const [year, month] = key.split('-').map(Number)
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
}
export const inSpan = (day, span) => Boolean(day) && String(day).slice(0, 10) >= span.from && String(day).slice(0, 10) <= span.to

// ---------- Status ----------

// "Open" in answers about one register keeps its long-standing meaning: anything not finished, and not a live
// permit or active item either ("Active" and "Approved" are where those registers are meant to be).
const NOT_OPEN = /(closed|completed|approved|cancelled|rejected|finalised|published|verified|checked out|exited|issued|resolved|passed|delivered|in stock|in service|active|received|sent)/i
// Finished for good: these never need anyone's attention again (used for overdue checks and briefings).
const FINISHED = /(closed|completed|cancelled|rejected|finalised|published|verified|checked out|exited|resolved|passed|delivered|in stock|received|sent|re-inspected|compliant|certified|calibrated|accepted|released|returned|archived|withdrawn|removed|retired|inactive|disabled)/i

export const isOpen = (record) => !NOT_OPEN.test(String(record.status ?? ''))
export const isFinished = (record) => FINISHED.test(String(record.status ?? ''))

// Permit statuses that still need someone once the valid-until date passes: live, or waiting for a decision.
const PERMIT_PENDING = /^(approved|active|expiring|submitted|pending approval|safety checked)$/i

/** Past its date and still needing work. Permits count as overdue only while they are live or waiting. */
export function isOverdue(record, today) {
  if (!record.date || String(record.date).slice(0, 10) >= today) return false
  if (record.type === 'worker' || record.type === 'contractor' || record.type === 'project') return false
  if (record.type === 'permit') return PERMIT_PENDING.test(String(record.status ?? ''))
  return !isFinished(record)
}

// ---------- Places, people and age ----------

const PLACE_WORDS = 'block|zone|deck|level|floor|tower|gate|sump|pier|bay|shaft|grid|wing|basement|terrace|roof|yard|laydown|workshop|store|plant room|haul road|core|podium|pit|span|segment|bridge|station|ramp'
const PLACE = new RegExp(`\\b(${PLACE_WORDS})\\s*[-#:]?\\s*(\\d{1,3}[a-z]?|[a-z]\\d{0,2})?\\b`, 'gi')
const placeLabel = (word, id) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}${id ? ` ${id.toUpperCase()}` : ''}`

/** Places a question names ("Block C", "Level 3", "Gate 2"), each with a pattern that finds it in record text. */
export function areasIn(text) {
  const out = []
  for (const match of String(text ?? '').matchAll(PLACE)) {
    const word = match[1].toLowerCase()
    const id = match[2] ?? ''
    // A bare place word ("the roof", "the yard") only counts for words that are places on their own.
    if (!id && !/^(roof|terrace|basement|yard|laydown|workshop|store|plant room|haul road|podium|ramp)$/.test(word)) continue
    // "level 3" inside a phrase like "risk level 3" is not a place.
    if (/^level$/.test(word) && /\b(risk|noise|danger|priority|severity)\s+$/i.test(String(text).slice(0, match.index))) continue
    const label = placeLabel(word, id)
    if (out.some((area) => area.label === label)) continue
    const pattern = new RegExp(`\\b${escapeRegex(word).replace(/\s+/g, '\\s*')}\\s*[-#:]?\\s*${id ? `${escapeRegex(id)}\\b` : ''}`, 'i')
    out.push({ label, pattern })
  }
  return out
}

export const recordMatchesAreas = (record, areas) => areas.every((area) => area.pattern.test(`${record.location ?? ''} ${record.name ?? ''}`))

/**
 * The person or company a question names, matched against who owns the given records (and the work party
 * on permits). Returns the stored value, or null.
 */
export function personIn(text, rows) {
  const words = new Set(wordsOf(text).filter((word) => word.length >= 3))
  if (!words.size) return null
  const values = new Map()
  for (const row of rows) {
    for (const value of [row.owner, row.meta?.workParty, row.meta?.contractor]) {
      if (typeof value === 'string' && value.trim()) values.set(value.trim(), (values.get(value.trim()) ?? 0) + 1)
    }
  }
  let best = null
  for (const value of values.keys()) {
    const parts = wordsOf(value).filter((part) => part.length >= 3 && !/^(team|zone|site|safety|the|and|ltd|pvt|co|company|contractors?)$/.test(part))
    if (!parts.length) continue
    const hits = parts.filter((part) => words.has(part)).length
    if (!hits) continue
    const score = hits / parts.length + hits
    if (!best || score > best.score) best = { value, score }
  }
  return best?.value ?? null
}

export const recordHasPerson = (record, person) => [record.owner, record.meta?.workParty, record.meta?.contractor].some((value) => typeof value === 'string' && value.trim() === person)

/** "older than 7 days", "more than a week old", "open for 2 weeks" → a number of days, or null. */
export function ageIn(text) {
  const lower = normaliseText(text)
  const number = lower.match(/\b(?:older than|more than|over|at least|for)\s+(\d{1,3})\s+(day|days|week|weeks)\b/)
  if (number) return Number(number[1]) * (number[2].startsWith('week') ? 7 : 1)
  if (/\b(older than|more than|over) (a|one) week\b/.test(lower)) return 7
  if (/\b(older than|more than|over) (a|one) month\b/.test(lower)) return 30
  return null
}

// ---------- Writing records ----------

export const pickSources = (records) => records.slice(0, 6).map((record) => ({
  id: record.id, code: record.code, name: record.name, module: record.module, type: record.type, status: record.status, dueDate: record.date,
}))

const filled = (value) => value !== undefined && value !== null && String(value).trim() !== ''

/** The register's own detail fields that a record has filled in, as "Label: value". */
export function detailPairs(record, limit = 20) {
  const register = registers[record.type]
  return (register?.fields ?? [])
    .filter((field) => filled(record.meta?.[field.key]))
    .slice(0, limit)
    .map((field) => `${field.label}: ${record.meta[field.key]}`)
}

/** One bullet line for a record in a list. */
export function recordLine(record, { details = 2 } = {}) {
  const extra = detailPairs(record, details).join(', ')
  return `• ${record.code} · ${record.name} — ${record.status} · ${record.owner} · ${record.date}${record.location ? ` · ${record.location}` : ''}${extra ? ` · ${extra}` : ''}`
}

export const labelOf = (type) => registers[type]?.label ?? type
export const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`

/** Lower-case plural name of a register's records for sentences: "observations", "work permits". */
export function recordWord(type, count = 2) {
  const label = labelOf(type)
  const lower = /^[A-Z0-9 /&]+$/.test(label) || /^(NCR|CAPA|TPI|LOTO|JSA)/.test(label) ? label : label.toLowerCase()
  if (count === 1) return lower
  if (/(s|sh|ch|x)$/i.test(lower)) return `${lower}es`
  if (/[^aeiou]y$/i.test(lower)) return `${lower.slice(0, -1)}ies`
  return /\)$/.test(lower) ? lower : `${lower}s`
}
