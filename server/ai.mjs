// Local, deterministic Biggie engine. It reasons over real project records — no external model or network call.
import { registers } from './registers.mjs'
import { monthName, reportAnswer } from './report-summary.mjs'

const TYPE_LABELS = {
  observation: ['Observations', 'Observations', 'Open'],
  permit: ['Permit to Work', 'Permit to Work', 'Draft'],
  ncr: ['NCR / CAPA', 'NCR / CAPA', 'Open'],
  incident: ['Incidents', 'Incidents', 'Open'],
  inspection: ['Inspections', 'Inspections', 'Scheduled'],
}

// Which part of the monthly safety report a question is about. Order matters: the first match wins.
const REPORT_SECTIONS = [
  ['next', /\b(fix|focus|improve|priorit\w*|recommend\w*|action plan|next month)\b/i],
  ['injuries', /first[- ]?aid|injur|near[- ]?(hit|miss)|medical treatment|fatal|disabilit|high[- ]potential|\blti\b|lost[- ]?time/i],
  ['training', /training|toolbox|\btbt\b|induct/i],
  ['ncr', /\bncrs?\b|non[- ]?conformance/i],
  ['score', /\bscore|\brating\b/i],
  ['workforce', /manpower|man[- ]?hours?|man[- ]?days?|safe man|headcount/i],
  ['observations', /observation|hazard|unsafe|root cause|violation/i],
]
// Live register types that cover the same ground as each report section.
const SECTION_TYPES = {
  injuries: ['incident', 'near_miss'], training: ['toolbox_talk', 'training', 'induction'], ncr: ['ncr'], score: [], next: [],
  workforce: ['worker', 'employee'], observations: ['observation', 'unsafe_act', 'unsafe_condition'],
}
const FOCUS_SECTION = { observation: 'observations', unsafe_act: 'observations', unsafe_condition: 'observations', incident: 'injuries', near_miss: 'injuries', ncr: 'ncr', toolbox_talk: 'training', training: 'training', induction: 'training', safety_statistics: 'all', report: 'all' }
const ABOUT_REPORT = /\bmonth|report|performance|statistic|\bkpis?\b/i
// Names the monthly report itself, so it wins over a register with a similar name.
const NAMES_MONTHLY_REPORT = /\bmonth(ly)?\b|safety (performance )?report|\bmonthly\b/i

function reportSectionFor(text) {
  for (const [section, pattern] of REPORT_SECTIONS) if (pattern.test(text)) return section
  return ABOUT_REPORT.test(text) ? 'all' : null
}

const reportActions = () => [
  { label: 'Open monthly report', action: 'navigate', target: 'monthly-report' },
  { label: 'Summarise this month', action: 'prompt', prompt: 'Summarise this month’s safety report' },
  { label: 'What to fix next month', action: 'prompt', prompt: 'Based on the monthly safety report, what should we fix first next month?' },
]

function containsTamil(text) { return /[\u0B80-\u0BFF]/.test(text) }
function detectLanguage(message, requested) {
  if (containsTamil(message)) return 'ta'
  if (requested === 'ta') return 'ta'
  if (requested === 'tanglish') return 'tanglish'
  if (requested === 'en') return 'en'
  return /\b(vanakkam|eppadi|epdi|evlo|enna|sollu|venum|iruku|irukka|panna|mudiyuma|nalla|seri|illa)\b/i.test(message) ? 'tanglish' : 'en'
}

const pickSources = (records) => records.slice(0, 6).map((record) => ({
  id: record.id, code: record.code, name: record.name, module: record.module, type: record.type, status: record.status, dueDate: record.date,
}))

function briefing(d, records, projectName, lang) {
  const s = d.stats
  const expiring = records.filter((r) => r.type === 'permit' && ['Expiring', 'Pending approval'].includes(r.status)).slice(0, 3)
  const critical = d.alerts.slice(0, 3)
  if (lang === 'ta') {
    return {
      content: `${projectName} தற்போதைய நிலை:\n\n• பாதுகாப்பு இணக்க நிலை ${s.compliance}% (இலக்கு ${s.complianceTarget}%).\n• ${s.activePermits} செயலில் உள்ள அனுமதிகள்; ${s.pendingPermitApprovals} ஒப்புதலுக்காக காத்திருக்கின்றன.\n• ${s.openObservations} திறந்த கவனிப்புகள், ${s.openNcr} திறந்த NCR; ${s.openIncidents} சம்பவங்கள் மதிப்பாய்வில் உள்ளன.\n• தளத்தில் ${s.workforceInside} பணியாளர்கள் உள்ளனர். ${s.lostTime} நேர இழப்பு சம்பவங்கள் பதிவாகியுள்ளன.\n\nமுக்கிய நடவடிக்கை:\n${critical.map((r) => `• ${r.code} — ${r.name} (${r.status})`).join('\n') || '• அவசர எச்சரிக்கைகள் இல்லை.'}\n\nபரிந்துரை: காலாவதியாகும் அனுமதிகளை மூடவும், திறந்த NCR-க்கான திருத்த நடவடிக்கையை உறுதிப்படுத்தவும்.`,
      sources: pickSources([...expiring, ...d.alerts, ...d.approvals]),
    }
  }
  if (lang === 'tanglish') {
    return {
      content: `${projectName} current status:\n\n• Safety compliance ${s.compliance}% (target ${s.complianceTarget}%).\n• ${s.activePermits} active/approved permits, ${s.pendingPermitApprovals} pending approval.\n• ${s.openObservations} open observations, ${s.openNcr} open NCR, ${s.openIncidents} incident review-la irukku.\n• Site-la ${s.workforceInside} workers inside. Lost time incidents ${s.lostTime}.\n\nFocus today:\n${critical.map((r) => `• ${r.code} — ${r.name} (${r.status})`).join('\n') || '• No urgent alerts.'}\n\nSuggestion: expiring permits close pannunga, open NCR corrective action verify pannunga.`,
      sources: pickSources([...expiring, ...d.alerts, ...d.approvals]),
    }
  }
  return {
    content: `Here is the live position for ${projectName}:\n\n• Safety compliance is ${s.compliance}% against a ${s.complianceTarget}% target (${s.complianceDelta >= 0 ? '+' : ''}${s.complianceDelta} pts month on month).\n• ${s.activePermits} active or approved permits; ${s.pendingPermitApprovals} awaiting approval and ${s.expiringPermits} expiring.\n• ${s.openObservations} open observations and ${s.openNcr} open NCRs (${s.pendingNcr} in progress).\n• ${s.incidents} incidents recorded, ${s.openIncidents} under review, ${s.nearMiss} near miss${s.nearMiss === 1 ? '' : 'es'} and ${s.lostTime} lost-time incidents.\n• ${s.workforceInside} of ${s.totalWorkforce} registered workers are currently inside.\n\nPriority actions\n${critical.map((r) => `• ${r.code} · ${r.name} — ${r.status} (${r.priority})`).join('\n') || '• No critical alerts in this scope.'}\n\nRecommended next steps\n1. Close out or extend the permit${s.expiringPermits === 1 ? '' : 's'} expiring today.\n2. Assign an owner and due date to every open observation and NCR.\n3. ${d.correctiveActions.find((c) => c.name === 'Open')?.value ? 'Review open corrective actions before the next safety walk.' : 'Maintain the current corrective action closure rate.'}`,
    sources: pickSources([...expiring, ...d.alerts, ...d.approvals]),
  }
}

function focusReply(topic, d, records, lang) {
  const s = d.stats
  const filter = (fn) => records.filter(fn)
  let title = ''
  let bullets = []
  let rows = []
  let advice = ''
  if (topic === 'permits') {
    const permits = filter((r) => r.type === 'permit')
    title = lang === 'ta' ? 'அனுமதிகள்' : lang === 'tanglish' ? 'Permits status' : 'Permit to Work'
    bullets = permits.slice(0, 6).map((r) => `${r.code} · ${r.name} — ${r.status} (${r.owner}, due ${r.date})`)
    advice = `${s.activePermits} active/approved · ${s.pendingPermitApprovals} pending approval · ${s.expiringPermits} expiring`
  } else if (topic === 'workforce') {
    const workers = filter((r) => r.type === 'worker')
    title = lang === 'ta' ? 'பணியாளர் நிலை' : lang === 'tanglish' ? 'Workforce status' : 'Workforce & gate'
    bullets = workers.map((r) => `${r.code} · ${r.name} — ${r.status} (${r.owner}${r.trade ? `, ${r.trade}` : ''})`)
    advice = `${s.workforceInside} of ${s.totalWorkforce} workers inside · ${s.pendingVisitors} visitor approvals pending`
  } else if (topic === 'incidents' || topic === 'observations') {
    rows = filter((r) => topic === 'incidents' ? r.type === 'incident' : ['observation', 'ncr', 'incident'].includes(r.type))
    title = topic === 'incidents'
      ? (lang === 'ta' ? 'சம்பவங்கள்' : 'Incidents & near misses')
      : (lang === 'ta' ? 'கவனிப்புகள் மற்றும் NCR' : 'Observations, NCR & corrective actions')
    bullets = rows.slice(0, 7).map((r) => `${r.code} · ${r.name} — ${r.status} (${r.priority}, ${r.owner})`)
    advice = topic === 'incidents'
      ? `${s.incidents} incidents · ${s.nearMiss} near misses · ${s.lostTime} lost-time · ${s.openIncidents} under review`
      : `${s.openObservations} open observations · ${s.openNcr} open NCRs · ${s.closedNcr} closed NCRs`
  } else if (topic === 'equipment' || topic === 'ppe') {
    rows = filter((r) => topic === 'equipment' ? r.type === 'equipment' : r.type === 'ppe')
    title = topic === 'equipment' ? 'Equipment & certifications' : 'PPE stock'
    bullets = rows.slice(0, 6).map((r) => `${r.code} · ${r.name} — ${r.status} (due ${r.date})`)
    advice = topic === 'equipment' ? `${d.expiringCertificates.length} certificate or inspection items need attention.` : 'Check low-stock PPE lines before the next shift.'
  } else {
    rows = filter((r) => ['inspection', 'audit'].includes(r.type))
    title = lang === 'ta' ? 'தணிக்கைகள் மற்றும் ஆய்வுகள்' : 'Audits & inspections'
    bullets = rows.slice(0, 7).map((r) => `${r.code} · ${r.name} — ${r.status} (${r.owner}, ${r.date})`)
    advice = `Inspection completion ${s.inspectionRate}% (${s.inspectionsCompleted}/${s.inspectionsTotal}).`
  }
  const header = lang === 'ta' ? `${title} — தற்போதைய தரவு:` : lang === 'tanglish' ? `${title} — current data:` : `${title} — live record data:`
  const close = lang === 'ta' ? 'பரிந்துரை' : lang === 'tanglish' ? 'Suggestion' : 'What this means'
  const empty = lang === 'ta' ? 'இந்தத் துறையில் பதிவுகள் எதுவும் இல்லை.' : 'No records are available in this scope yet.'
  return {
    content: `${header}\n\n${bullets.length ? bullets.map((b) => `• ${b}`).join('\n') : `• ${empty}`}\n\n${close}: ${advice}`,
    sources: pickSources(rows),
  }
}

function proposalReply(message, d, projectName, lang, ownerName = '') {
  const owner = ownerName || 'You'
  const match = message.match(/\b(observation|permit|ncr|incident|inspection)\b/i)
  const type = (match?.[1] ?? 'observation').toLowerCase()
  const [module, label, status] = TYPE_LABELS[type] ?? TYPE_LABELS.observation
  const afterColon = message.includes(':') ? message.split(':').slice(1).join(':').trim() : ''
  const rawName = (afterColon || message.replace(/^(please\s+)?(create|draft|raise|log|open|prepare)\s+(an?|one)?\s*/i, '').replace(new RegExp(`^${type}\\s*`, 'i'), '').trim().replace(/^(for|about|regarding|on|of)\s+/i, '')).replace(/[.\s]+$/, '').trim()
  const cleanName = rawName || `New ${type}`
  const name = cleanName.charAt(0).toUpperCase() + cleanName.slice(1)
  const prefix = { observation: 'OBS', permit: 'PTW', ncr: 'NCR', incident: 'INC', inspection: 'INS' }[type]
  const code = `${prefix}-2026-${String(Math.floor(400 + Math.random() * 500))}`
  const priority = /critical|fatal|collapse|fire|electrocut|gas/i.test(message) ? 'Critical' : /fall|height|crane|confined|hit|struck|live/i.test(message) ? 'High' : 'Medium'
  const today = new Date().toISOString().slice(0, 10)
  const article = /^[aeiou]/i.test(type) ? 'an' : 'a'
  const intro = lang === 'ta'
    ? `நான் ${projectName}-க்கு ஒரு ${label} வரைவை தயார் செய்துள்ளேன். சரிபார்த்து உருவாக்கவும்.`
    : lang === 'tanglish'
      ? `${projectName}-க்கு ${label} draft ready. Confirm pannunga, create aagum.`
      : `I have prepared ${article} ${type} draft for ${projectName}. Review and confirm to create it as a real record.`
  return {
    content: `${intro}\n\n• Name: ${name}\n• Reference: ${code}\n• Priority: ${priority}\n• Owner: ${owner}\n• Due: ${today}\n\nNothing is saved until you confirm. Required workflow checks are still enforced by the server.`,
    proposal: { kind: 'create_record', projectName, payload: { module, type, name, code, owner, status, date: today, priority, description: `Raised from Biggie: ${message.trim().slice(0, 400)}`, location: '' }, label: `Create ${type} draft` },
    sources: [],
  }
}

function extractAttachments(message) {
  const docs = []
  const images = []
  const marker = /\[(Attached document|Image attached): ([^\]\n]+)\]/g
  const matches = [...message.matchAll(marker)]
  matches.forEach((match, index) => {
    const start = (match.index ?? 0) + match[0].length
    const end = index + 1 < matches.length ? matches[index + 1].index ?? message.length : message.length
    if (match[1] === 'Attached document') {
      const name = match[2].replace(/ — .*$/, '').trim()
      docs.push({ name, content: message.slice(start, end).trim() })
    } else {
      images.push(match[2].replace(/ — .*$/, '').trim())
    }
  })
  const body = message.replace(marker, '').replace(/\n{3,}/g, '\n\n').trim()
  return { docs, images, body }
}

function attachmentReply({ docs, images, body, dashboard, records, projectName, lang }) {
  const labels = lang === 'ta'
    ? { title: 'ஆவணப் பகுப்பாய்வு', extracted: 'எடுக்கப்பட்ட விவரம்', refs: 'கண்டறியப்பட்ட குறிப்புகள்', keywords: 'முக்கிய சொற்கள்', linked: 'இணைக்கப்பட்ட நேரடிப் பதிவுகள்', excerpt: 'ஆவணச் சுருக்கம்', none: 'இணைக்கப்பட்ட நேரடிப் பதிவுகள் எதுவும் இல்லை.', suggestion: 'பரிந்துரை' }
    : lang === 'tanglish'
      ? { title: 'Document analysis', extracted: 'Extracted', refs: 'References found', keywords: 'Keywords', linked: 'Linked live records', excerpt: 'Document excerpt', none: 'No matching live records in this scope.', suggestion: 'Suggestion' }
      : { title: 'Document analysis', extracted: 'Extracted', refs: 'References found', keywords: 'Keywords', linked: 'Linked live records', excerpt: 'Document excerpt', none: 'No matching live records in this scope.', suggestion: 'Suggestion' }
  const sections = []
  const sources = []
  let linkedCount = 0
  const pushLinked = (record) => {
    if (!record || sources.some((source) => source.id === record.id)) return
    sources.push(record)
  }
  docs.forEach((doc) => {
    const text = doc.content.replace(/\s+/g, ' ').trim()
    const words = text ? text.split(/\s+/).length : 0
    const sentences = text ? text.split(/[.!?]+(?:\s|$)/).map((part) => part.trim()).filter(Boolean).length : 0
    const lines = text ? doc.content.split(/\n+/).map((line) => line.trim()).filter(Boolean).length : 0
    const codes = [...new Set((text.match(/\b(?:PTW|OBS|NCR|INC|INS|WRK|VIS|VEH|GA|MGP|ACT|AUD|TRN|DOC)-\d{3,4}(?:-\d+)?\b/gi) ?? []).map((code) => code.toUpperCase()))]
    const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'near', 'needs', 'need', 'have', 'has', 'are', 'was', 'were', 'will', 'must', 'every', 'into', 'over', 'under', 'between', 'within', 'remain', 'open', 'site', 'document', 'attached', 'permit'])
    const keywords = [...new Set((text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []).filter((word) => !stop.has(word)))].slice(0, 6)
    const matched = []
    codes.forEach((code) => { const record = records.find((item) => String(item.code).toUpperCase() === code); if (record) matched.push(record) })
    if (matched.length === 0) {
      const lower = text.toLowerCase()
      const wantedTypes = []
      if (/hot work|fire|gas test|confined space|isolation|permit|ptw/.test(lower)) wantedTypes.push('permit')
      if (/observation|hazard|unsafe|barricade|edge protection|housekeeping/.test(lower)) wantedTypes.push('observation')
      if (/ncr|capa|corrective|non-conformance/.test(lower)) wantedTypes.push('ncr')
      if (/incident|injury|near miss|lost time/.test(lower)) wantedTypes.push('incident')
      wantedTypes.forEach((type) => {
        records.filter((item) => item.type === type).slice(0, 2).forEach((record) => matched.push(record))
      })
    }
    const unique = matched.filter((record, index) => matched.findIndex((item) => item.id === record.id) === index).slice(0, 5)
    unique.forEach(pushLinked)
    linkedCount += unique.length
    const bulletLines = [
      `• ${labels.extracted}: ${words} words · ${sentences} sentence${sentences === 1 ? '' : 's'}${lines > 1 ? ` · ${lines} lines` : ''}.`,
      codes.length ? `• ${labels.refs}: ${codes.join(', ')}.` : '',
      keywords.length ? `• ${labels.keywords}: ${keywords.join(', ')}.` : '',
      `• ${labels.excerpt}: “${text.length > 190 ? `${text.slice(0, 187)}…` : text}”`,
    ].filter(Boolean)
    const linkedLines = unique.length
      ? unique.map((record) => `• ${record.code} · ${record.name} — ${record.status} (${record.owner}, due ${record.date})`).join('\n')
      : `• ${labels.none}`
    sections.push(`${labels.title} · ${doc.name}\n\n${bulletLines.join('\n')}\n\n${labels.linked}\n${linkedLines}`)
  })
  if (images.length) {
    const names = images.join(', ')
    sections.push(lang === 'ta'
      ? `படம் இணைக்கப்பட்டுள்ளது: ${names}. படங்கள் முன்னோட்டமாக மட்டுமே இருக்கும் — படத்தில் உள்ள விவரங்களை உரையாக எழுதினால் நேரடிப் பதிவுகளுடன் இணைத்து பகுப்பாய்வு செய்ய முடியும்.`
      : `Image attached: ${names}. Images stay as a preview in this local workspace — describe what the photo shows in text and I will link it to the live records and risk registers.`)
  }
  const s = dashboard.stats
  const suggestion = lang === 'ta'
    ? `${projectName}: ${s.openObservations} திறந்த கவனிப்புகள், ${s.pendingPermitApprovals} ஒப்புதலுக்காக காத்திருக்கும் அனுமதிகள். ஆவணத்தில் உள்ள குறிப்புகளை நேரடிப் பதிவுகளுடன் சரிபார்த்து, தேவையான பணியை ஒதுக்கவும்.`
    : lang === 'tanglish'
      ? `${projectName}: ${s.openObservations} open observations, ${s.pendingPermitApprovals} permits pending approval. Document-la irukura references-ai live records-oda verify pannunga, aprom action assign pannunga.`
      : `${projectName} currently has ${s.openObservations} open observations and ${s.pendingPermitApprovals} permit${s.pendingPermitApprovals === 1 ? '' : 's'} awaiting approval. Verify every reference in the document against the linked live record before assigning corrective action.`
  const content = `${sections.join('\n\n')}\n\n${labels.suggestion}: ${suggestion}${body ? `\n\nRequest handled: “${body.length > 140 ? `${body.slice(0, 137)}…` : body}”` : ''}`
  return { content, sources: pickSources(sources), linkedCount }
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const terminalStatusPattern = /(closed|completed|approved|cancelled|rejected|finalised|published|verified|checked out|exited|issued|resolved|passed|delivered|in stock|in service|active|received|sent)/i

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

function registerFocusReply(type, { message, records, projectName, lang }) {
  const register = registers[type]
  if (!register) return null
  const allRows = records.filter((record) => record.type === type)
  const lower = message.toLowerCase()
  const codeMatch = message.toUpperCase().match(new RegExp(`\\b${escapeRegex(register.prefix)}-[A-Z0-9-]+`))
  if (codeMatch) {
    const hit = records.find((record) => record.code.toUpperCase() === codeMatch[0] && record.type === type)
    if (!hit) {
      return {
        content: `${register.label} · ${projectName}\n\nNo ${register.label.toLowerCase()} record with reference ${codeMatch[0]} exists in the authorized project scope. Nothing was fabricated.`,
        sources: [],
      }
    }
    const details = (register.fields ?? [])
      .map((field) => ({ label: field.label, value: hit.meta?.[field.key] }))
      .filter((item) => item.value !== undefined && item.value !== null && item.value !== '')
      .map((item) => `• ${item.label}: ${item.value}`)
    return {
      content: `${register.label} · ${hit.code}\n\n• Title: ${hit.name}\n• Status: ${hit.status}\n• ${register.ownerLabel}: ${hit.owner}\n• ${register.dateLabel}: ${hit.date}\n${details.length ? `${details.join('\n')}\n` : ''}${hit.description ? `\nNotes: ${hit.description}` : ''}`,
      sources: pickSources([hit]),
    }
  }

  const statuses = [...new Set(allRows.map((record) => record.status))].sort((a, b) => b.length - a.length)
  const today = new Date().toISOString().slice(0, 10)
  const openRows = allRows.filter((record) => !terminalStatusPattern.test(record.status))
  const matchedStatus = statuses.find((status) => lower.includes(status.toLowerCase()))
    ?? (/\bclosed\b/.test(lower) ? statuses.find((status) => /^(closed|completed)$/i.test(status)) : null)
  let selected = matchedStatus ? allRows.filter((record) => record.status === matchedStatus) : allRows
  let filterLabel = matchedStatus
  if (!matchedStatus && /\boverdue\b/.test(lower)) {
    selected = openRows.filter((record) => record.date && record.date < today)
    filterLabel = 'Overdue'
  } else if (!matchedStatus && /\bopen\b/.test(lower)) {
    selected = openRows
    filterLabel = 'Open'
  }
  const overdue = selected.filter((record) => !terminalStatusPattern.test(record.status) && record.date && record.date < today)
  const counts = new Map()
  for (const record of allRows) counts.set(record.status, (counts.get(record.status) ?? 0) + 1)
  const summary = [...counts.entries()].map(([status, count]) => `${status}: ${count}`).join(' · ')
  const lines = selected.slice(0, 8).map((record) => {
    const detail = (register.fields ?? [])
      .map((field) => ({ label: field.label, value: record.meta?.[field.key] }))
      .filter((item) => item.value !== undefined && item.value !== null && item.value !== '')
      .slice(0, 2)
      .map((item) => `${item.label}: ${item.value}`)
      .join(', ')
    return `• ${record.code} · ${record.name} — ${record.status} · ${record.owner} · ${record.date}${detail ? ` · ${detail}` : ''}`
  })
  const heading = lang === 'ta'
    ? `${register.label} — ${projectName} நேரடிப் பதிவுகள்:`
    : lang === 'tanglish'
      ? `${register.label} — ${projectName} live records:`
      : `${register.label} — live records for ${projectName}`
  const empty = allRows.length
    ? `No ${register.label.toLowerCase()} records match this filter${filterLabel ? ` (${filterLabel})` : ''}. ${allRows.length} ${register.label.toLowerCase()} record${allRows.length === 1 ? '' : 's'} exist in the authorized project scope.`
    : `No ${register.label.toLowerCase()} records exist in this authorized project scope yet.`
  const filterLine = filterLabel ? `Filter applied from your question: ${filterLabel} (${selected.length} of ${allRows.length}).` : `Showing all ${allRows.length} ${register.label.toLowerCase()} record${allRows.length === 1 ? '' : 's'}.`
  const body = [
    heading,
    filterLine,
    summary ? `Status breakdown: ${summary}` : '',
    '',
    lines.length ? lines.join('\n') : empty,
    overdue.length ? `\nOverdue: ${overdue.length} item${overdue.length === 1 ? '' : 's'} past the ${register.dateLabel.toLowerCase()} and not closed — ${overdue.slice(0, 3).map((record) => record.code).join(', ')}.` : '',
    allRows.length ? `\nNext step: open the ${register.label} register in SENTRAVA to update status with evidence and audit history. Only records from your authorized project scope are used.` : '',
  ].filter((line) => line !== null).join('\n')
  return { content: body.trim(), sources: pickSources(selected.length ? selected : allRows) }
}

export function generateAiReply({ message, language = 'auto', dashboard, records, projectName, focusType = null, ownerName = '' }) {
  const lang = detectLanguage(message, language)
  const text = message.trim()
  const lower = text.toLowerCase()
  const wantsCreate = /^(please\s+)?(create|draft|raise|log|open|prepare)\b/i.test(text) || /\b(create|draft|raise|log)\b.*\b(observation|permit|ncr|incident|inspection)\b/i.test(text)
  const focus = detectRegisterFocus(text) ?? (focusType && registers[focusType] ? focusType : null)
  const attachments = extractAttachments(text)
  if (!wantsCreate && (attachments.docs.length > 0 || attachments.images.length > 0)) {
    const reply = attachmentReply({ ...attachments, dashboard, records, projectName, lang })
    return {
      content: reply.content,
      meta: {
        language: lang, sources: reply.sources,
        suggestedActions: [
          { label: 'Open Permit to Work', action: 'navigate', target: 'permits' },
          { label: 'Open Observations', action: 'navigate', target: 'observations' },
          { label: 'Today’s briefing', action: 'prompt', prompt: 'Give me today’s safety briefing' },
        ],
      },
    }
  }
  if (wantsCreate) {
    const reply = proposalReply(text, dashboard, projectName, lang, ownerName)
    return { ...reply, meta: { language: lang, sources: reply.sources, proposal: reply.proposal, suggestedActions: [{ label: 'Open Permit to Work', action: 'navigate', target: 'permits' }, { label: 'Open Observations', action: 'navigate', target: 'observations' }] } }
  }
  const report = dashboard?.monthlyReport ?? null
  if (report && NAMES_MONTHLY_REPORT.test(text) && !/\bdaily\b|\bdlr\b/i.test(text)) {
    const section = reportSectionFor(text) ?? 'all'
    const content = reportAnswer(report, { projectName, lang, section, liveRecordCount: 1 })
    if (content) return { content, meta: { language: lang, sources: [], suggestedActions: reportActions() } }
  }
  // A register with no live records yet: the monthly report is the best source on the topic.
  if (focus && report && FOCUS_SECTION[focus] && !records.some((record) => record.type === focus)) {
    const content = reportAnswer(report, { projectName, lang, section: FOCUS_SECTION[focus], liveRecordCount: 0 })
    if (content) return { content, meta: { language: lang, sources: [], focusType: focus, suggestedActions: reportActions() } }
  }
  if (focus) {
    const scoped = registerFocusReply(focus, { message: text, records, projectName, lang })
    if (scoped) {
      const label = registers[focus].label
      return {
        content: scoped.content,
        meta: {
          language: lang,
          sources: scoped.sources,
          focusType: focus,
          suggestedActions: [
            { label: `${label}: open items`, action: 'prompt', prompt: `Show open ${label} records` },
            { label: `${label}: closed items`, action: 'prompt', prompt: `Show closed ${label} records` },
          ],
        },
      }
    }
  }
  if (report) {
    const section = reportSectionFor(text)
    const live = section && section !== 'all' ? records.filter((record) => SECTION_TYPES[section]?.includes(record.type)).length : 0
    // Questions about the month or the report, and topics the live registers cannot answer yet.
    if (section && (ABOUT_REPORT.test(text) || section === 'score' || live === 0)) {
      const content = reportAnswer(report, { projectName, lang, section, liveRecordCount: live })
      if (content) return { content, meta: { language: lang, sources: [], suggestedActions: reportActions() } }
    }
  }
  let topic = 'briefing'
  if (/permit|ptw|hot work|confined space|approval/i.test(lower)) topic = 'permits'
  else if (/worker|workforce|manpower|gate|inside|attendance|visitor|contractor/i.test(lower)) topic = 'workforce'
  else if (/incident|near miss|injury|lost time/i.test(lower)) topic = 'incidents'
  else if (/observation|ncr|capa|corrective|hazard|unsafe|risk/i.test(lower)) topic = 'observations'
  else if (/ppe|harness|helmet|stock/i.test(lower)) topic = 'ppe'
  else if (/equipment|crane|certificate|inspection|certif/i.test(lower)) topic = 'equipment'
  else if (/audit|inspection/i.test(lower)) topic = 'audit'
  let reply
  if (topic === 'briefing' && report && records.length === 0) {
    // Nothing in the live registers yet: brief from the monthly report instead of a page of zeros.
    reply = { content: reportAnswer(report, { projectName, lang, section: 'all' }), sources: [] }
  } else if (topic === 'briefing') reply = briefing(dashboard, records, projectName, lang)
  else reply = focusReply(topic, dashboard, records, lang)
  if (/^(hi|hello|hey|vanakkam|வணக்கம்)\b/i.test(lower) && text.length < 20) {
    reply = {
      content: lang === 'ta'
        ? `வணக்கம்! நான் Biggie. ${projectName} பற்றி அனுமதிகள், பணியாளர்கள், கவனிப்புகள், NCR, சம்பவங்கள் அல்லது பாதுகாப்பு இணக்கத்தைப் பற்றி கேட்கலாம். "இன்றைய சுருக்கத்தை கொடு" என்று முயற்சிக்கவும்.`
        : lang === 'tanglish'
          ? `Vanakkam! Naan Biggie. ${projectName} permits, workforce, observations, NCR, incidents, safety compliance pathi kekkalaam. "Today briefing" try pannunga.`
          : report
            ? `Hello — I'm Biggie, working from the live records and the ${monthName(report.month)} monthly safety report of ${projectName}. Ask me about manpower, observations, injuries, training, NCRs or the site score, or say "Summarise this month's safety report".`
            : `Hello — I'm Biggie, working from the live records of ${projectName}. Ask me about permits, workforce, observations, NCRs, incidents or compliance, or say "Give me today's briefing".`,
      sources: [], suggestedActions: report ? reportActions() : ['briefing', 'permits', 'workforce'].map((t) => ({ label: t === 'briefing' ? 'Today’s briefing' : t === 'permits' ? 'Permit status' : 'Workforce on site', action: 'prompt', prompt: t === 'briefing' ? 'Give me today’s safety briefing' : t === 'permits' ? 'Show permit status' : 'Who is on site?' })),
    }
  } else {
    const routeByTopic = { permits: 'permits', workforce: 'gate-dashboard', incidents: 'incidents', observations: 'observations', ppe: 'ppe', equipment: 'equipment', audit: 'audits', briefing: 'dashboard' }
    const labels = { permits: 'Open Permit to Work', workforce: 'Open Gate Dashboard', incidents: 'Open Incidents', observations: 'Open Observations', ppe: 'Open PPE', equipment: 'Open Equipment', audit: 'Open Audits', briefing: 'Open Global Dashboard' }
    reply.suggestedActions = topic === 'briefing' && report ? reportActions() : [
      { label: labels[topic], action: 'navigate', target: routeByTopic[topic] },
      { label: 'Today’s briefing', action: 'prompt', prompt: 'Give me today’s safety briefing' },
      { label: 'Draft a permit', action: 'prompt', prompt: 'Draft a hot work permit' },
    ]
  }
  return { content: reply.content, meta: { language: lang, sources: reply.sources ?? [], suggestedActions: reply.suggestedActions ?? [] } }
}
