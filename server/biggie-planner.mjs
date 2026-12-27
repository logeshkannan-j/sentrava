// Biggie's built-in engine: it works out what a question asks — records counted or listed, today's briefing, safety
// guidance, a workflow, a figure explained, a "can we start?" question, a draft record or a follow-up to the last
// answer — and answers it from the records the caller may see, the monthly safety report, the safety knowledge base
// and the workflow catalog. No model and no network call. The optional language model (server/biggie-model.mjs)
// only ever rewrites an answer this engine has already worked out.
import { registers } from './registers.mjs'
import { monthName, reportAnswer } from './report-summary.mjs'
import {
  accessDenied, actionOnRecordAnswer, briefingAnswer, cancelDraft, changesAnswer, checklistAnswer, codesAnswer, compareAnswer,
  continueDraft, explainAnswer, figureIn, greetingAnswer, groupAnswer, guidanceAnswer, mixedAnswer, overdueAnswer, processAnswer,
  recordAnswer, recordNotFound, registerAnswer, reply, startDraft, thanksAnswer, unknownAnswer, waitingForRoleAnswer,
} from './biggie-answers.mjs'
import { bestTopic, hasTamil, permitTypeIn, permitTypeNames, processFor, roleLabel as labelForRole, searchKnowledge, stepVerbIn, topicById } from './biggie-knowledge.mjs'
import { detectLanguage } from './biggie-language.mjs'
import { areasIn, isoDay, labelOf, navKeyFor, pageType, periodIn, pickSources, registerInText } from './biggie-records.mjs'
import { documentFollowUp, planDocumentQuestion } from './biggie-documents.mjs'
import { toolboxTalkFor } from './biggie-intel.mjs'

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const wordCount = (text) => String(text).split(/\s+/).filter(Boolean).length

// ---------- The monthly safety report (unchanged routing from the first Biggie engine) ----------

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
// The live register a report section's figures can be checked against, for questions about another month.
const SECTION_REGISTER = { observations: 'observation', injuries: 'incident', ncr: 'ncr', training: 'toolbox_talk', workforce: 'worker' }
const ABOUT_REPORT = /\bmonth|report|performance|statistic|\bkpis?\b/i
// Names the monthly report itself, so it wins over a register with a similar name.
const NAMES_MONTHLY_REPORT = /\bmonth(ly)?\b|safety (performance )?report|\bmonthly\b/i
// A question after figures, not guidance: only these send a topic the report covers to the report.
const REPORT_DATA_CUE = /\b(how many|how much|number of|count|total|figures?|stats?|statistics|status|summary|summar\w*|this month|so far|to date|till date|since (the )?start|what(?:'s| is| are) our|our (manpower|headcount|score|figures|numbers|stats))\b|எத்தனை|evlo|ethana/i

function reportSectionFor(text) {
  for (const [section, pattern] of REPORT_SECTIONS) if (pattern.test(text)) return section
  return ABOUT_REPORT.test(text) ? 'all' : null
}

const reportActions = () => [
  { label: 'Open monthly report', action: 'navigate', target: 'monthly-report' },
  { label: 'Summarise this month', action: 'prompt', prompt: 'Summarise this month’s safety report' },
  { label: 'What to fix next month', action: 'prompt', prompt: 'Based on the monthly safety report, what should we fix first next month?' },
]

function reportReply(ctx, section, liveRecordCount) {
  const content = reportAnswer(ctx.report, { projectName: ctx.projectName, lang: ctx.lang, section, liveRecordCount })
  if (!content) return null
  const month = monthName(ctx.report.month)
  return reply(content, {
    focusType: null,
    references: [{ kind: 'report', title: `${month} monthly safety report`, note: 'Workspace report' }],
    steps: [{ kind: 'report', label: 'Read the monthly safety report', detail: section === 'all' ? month : `${month}: ${section}` }],
    suggestedActions: reportActions(),
    context: { intent: 'report', section, query: ctx.text },
  })
}

/** "And last month?" after a report answer: the report covers one month, so other months come from live records. */
function reportPeriodFollowUp(ctx, previous, period) {
  if (!ctx.report) return null
  const section = previous.section ?? 'all'
  if (period.kind === 'month' && period.key === String(ctx.report.month).slice(0, 7)) return reportReply(ctx, section, 1)
  const month = monthName(ctx.report.month)
  const lead = ctx.lang === 'ta'
    ? `ஏற்றப்பட்ட மாதாந்திர அறிக்கை ${month}-க்கு மட்டும்; ${period.label}-க்கான அறிக்கை எண்கள் இல்லை.`
    : ctx.lang === 'tanglish' ? `Load aana monthly report ${month}-ku mattum dhaan; ${period.label}-ku report figures illa.` : `The monthly safety report loaded is for ${month}, so it has no figures for ${period.label}.`
  const type = SECTION_REGISTER[section]
  if (type && ctx.canView(type) && ctx.records.some((record) => record.type === type)) {
    const live = registerAnswer(ctx, type, `how many ${period.label}`, { wantsCount: true })
    return reply(`${lead} ${ctx.lang === 'en' ? 'From the live records:' : ''}\n\n${live.content}`, live.meta)
  }
  return reply(lead, { suggestedActions: reportActions(), context: { intent: 'report', section, query: previous.query } })
}

// ---------- Attachments (unchanged from the first Biggie engine, with role checks on the figures) ----------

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

function attachmentReply(ctx, { docs, images, body }) {
  const { lang, projectName, records } = ctx
  const labels = lang === 'ta'
    ? { title: 'ஆவணப் பகுப்பாய்வு', extracted: 'எடுக்கப்பட்ட விவரம்', refs: 'கண்டறியப்பட்ட குறிப்புகள்', keywords: 'முக்கிய சொற்கள்', linked: 'இணைக்கப்பட்ட நேரடிப் பதிவுகள்', excerpt: 'ஆவணச் சுருக்கம்', none: 'இணைக்கப்பட்ட நேரடிப் பதிவுகள் எதுவும் இல்லை.', suggestion: 'பரிந்துரை' }
    : { title: 'Document analysis', extracted: 'Extracted', refs: 'References found', keywords: 'Keywords', linked: 'Linked live records', excerpt: 'Document excerpt', none: 'No matching live records in this scope.', suggestion: 'Suggestion' }
  const sections = []
  const sources = []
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
  const s = ctx.stats ?? {}
  const figures = ctx.canView('observation') && ctx.canView('permit') && s.openObservations !== undefined && s.pendingPermitApprovals !== undefined
  const suggestion = lang === 'ta'
    ? `${figures ? `${projectName}: ${s.openObservations} திறந்த கவனிப்புகள், ${s.pendingPermitApprovals} ஒப்புதலுக்காக காத்திருக்கும் அனுமதிகள். ` : ''}ஆவணத்தில் உள்ள குறிப்புகளை நேரடிப் பதிவுகளுடன் சரிபார்த்து, தேவையான பணியை ஒதுக்கவும்.`
    : lang === 'tanglish'
      ? `${figures ? `${projectName}: ${s.openObservations} open observations, ${s.pendingPermitApprovals} permits pending approval. ` : ''}Document-la irukura references-ai live records-oda verify pannunga, aprom action assign pannunga.`
      : `${figures ? `${projectName} currently has ${s.openObservations} open observations and ${s.pendingPermitApprovals} permit${s.pendingPermitApprovals === 1 ? '' : 's'} awaiting approval. ` : ''}Verify every reference in the document against the linked live record before assigning corrective action.`
  const content = `${sections.join('\n\n')}\n\n${labels.suggestion}: ${suggestion}${body ? `\n\nRequest handled: “${body.length > 140 ? `${body.slice(0, 137)}…` : body}”` : ''}`
  return reply(content, {
    sources: pickSources(sources),
    steps: [{ kind: 'records', label: 'Read the attachment and matched live records', detail: `${docs.length} document${docs.length === 1 ? '' : 's'}, ${images.length} image${images.length === 1 ? '' : 's'}` }],
    suggestedActions: [
      { label: 'Open Permit to Work', action: 'navigate', target: 'permits' },
      { label: 'Open Observations', action: 'navigate', target: 'observations' },
      { label: 'Today’s briefing', action: 'prompt', prompt: 'Give me today’s safety briefing' },
    ],
    context: { intent: 'attachment', codes: sources.map((record) => record.code).slice(0, 25) },
  })
}

// ---------- What a question asks ----------

const GREETING = /^(hi+|hello|hey|hai|vanakkam|வணக்கம்|good (morning|afternoon|evening|day))\b/i
const THANKS = /^(thanks|thank you|thank u|thx|ty|nandri|நன்றி|cheers|ok(ay)? thanks?)\b/i
const CANCEL = /^(cancel|stop|no|nope|never ?mind|forget it|leave it|don'?t|discard|vendaam|venaam|vendam|வேண்டாம்|இல்லை|illa)\b/i
const QUESTION = /^(how|who|whom|what|whats|what's|when|where|why|which|is|are|was|were|do|does|did|should|shall|will|would|can i|can we|may i|show|list|give|tell|explain|any)\b|\?\s*$/i

// Drafting a record.
const CREATE_VERB = /^(?:(?:please|pls|kindly)\s+)?(?:(?:can|could|would|will) you\s+(?:please\s+)?)?(?:(?:create|draft|raise|prepare)\b|log(?!\s+(?:in|out|on|off)\b)\b|(?:record|report|add|make|start|file|open|submit|register)\s+(?:a|an|one|new)\b|new\s+(?:observation|permit|ncr|incident|near miss|inspection|hazard)\b\s*[:\-–])/i
const CREATE_ANYWHERE = /\b(create|draft|raise|log)\b.*\b(observation|permit|ncr|incident|inspection|near miss|unsafe act|unsafe condition|toolbox talk|corrective action|hazard)\b/i
const CREATE_LOCAL = /\b(create|raise|log|draft|register|report|podu|podunga|pottu)\s+(pannu|pannunga|panni|pannidu|pannuga|kudu|kudunga|vidu|vidunga)\b|உருவாக்கு|பதிவு செய்|எழுப்பு|பதிவிடு/i
const POLITE_ASK = /^(?:(?:please|pls|kindly)\s+)?(?:can|could|would|will) you\b/i
// "Draft permits", "open observations": a status, not a request to create.
const STATUS_PLURAL = /^(?:show\s+(?:me\s+)?)?(?:the\s+|all\s+)?(?:draft|open|new|raised|logged)\s+(?:permits|observations|ncrs|incidents|records|items|inspections|ones)\b/i

const CREATE_TYPES = [
  ['near_miss', /\bnear[- ]?(miss|hit)(es)?\b|நூலிழை/i],
  ['unsafe_act', /\bunsafe acts?\b/i],
  ['unsafe_condition', /\bunsafe conditions?\b/i],
  ['toolbox_talk', /\btool ?box( talks?)?\b|\btbt\b|டூல்பாக்ஸ்/i],
  ['corrective_action', /\bcorrective actions?\b/i],
  ['capa', /\bcapas?\b/i],
  ['ncr', /\bncrs?\b|non[- ]?conformances?|என்சிஆர்/i],
  ['incident', /\bincidents?\b|\baccidents?\b|விபத்து|சம்பவ/i],
  ['inspection', /\b(safety )?inspections?\b/i],
  ['permit', /\bpermits?\b|\bptw\b|அனுமதி/i],
  ['observation', /\bobservations?\b|\bobs\b|\bhazards?\b|கவனிப்பு/i],
]
// The register's own name at the start of what is left, so it is not taken as the record's title.
const REGISTER_HEAD = {
  permit: /^(?:(?:hot work|hot-work|confined space|work at height|height work|height|electrical|electrical isolation|excavation|lifting|cold work|general work)\s+)?(?:work\s+)?(?:permit|ptw)s?(?:\s+to\s+work)?\b/i,
  observation: /^(?:safety\s+)?(?:observation|obs|hazard)s?\b/i,
  ncr: /^(?:ncr|non[- ]?conformance(?:\s+report)?)s?\b/i,
  incident: /^(?:incident|accident)s?(?:\s+report)?\b/i,
  near_miss: /^near[- ]?(?:miss|hit)(?:es)?(?:\s+report)?\b/i,
  unsafe_act: /^unsafe acts?\b/i,
  unsafe_condition: /^unsafe conditions?\b/i,
  inspection: /^(?:safety\s+)?inspections?\b/i,
  toolbox_talk: /^(?:tool ?box talks?|tbt)\b/i,
  corrective_action: /^corrective actions?\b/i,
  capa: /^capas?\b/i,
}
const CREATE_STRIP = /^(?:(?:please|pls|kindly)\s+)?(?:(?:can|could|would|will) you\s+(?:please\s+)?)?(?:create|draft|raise|log|prepare|record|report|add|make|start|file|open|submit|register|new)\s+(?:(?:a|an|one|new|the)\s+)*/i

function wantsCreate(text) {
  if (STATUS_PLURAL.test(text)) return false
  if (CREATE_VERB.test(text)) return true
  if (QUESTION.test(text) && !POLITE_ASK.test(text)) return false
  if (/லாமா|laama|lama\b/i.test(text)) return false
  return CREATE_ANYWHERE.test(text) || CREATE_LOCAL.test(text)
}

function createTypeIn(text) {
  let best = null
  for (const [type, pattern] of CREATE_TYPES) {
    if (!registers[type]) continue
    const match = pattern.exec(text)
    if (match && (!best || match.index < best.index)) best = { type, index: match.index }
  }
  return best?.type ?? registerInText(text, { generic: false }) ?? 'observation'
}

function draftName(text, type) {
  const colon = text.indexOf(':')
  if (colon >= 0 && text.slice(colon + 1).trim()) return text.slice(colon + 1).trim()
  if (hasTamil(text)) {
    return text.replace(CREATE_LOCAL, '').replace(/கவனிப்பு|அனுமதி|என்சிஆர்|விபத்து|சம்பவம்|நூலிழை/g, '').replace(/^[\s,.;:–—-]+|[\s,.;:–—-]+$/g, '').trim()
  }
  let rest = text.replace(CREATE_STRIP, '')
  const head = REGISTER_HEAD[type] ?? new RegExp(`^${escapeRegex(registers[type]?.label ?? type)}s?\\b`, 'i')
  rest = rest.replace(head, '').trim()
  rest = rest.replace(/^(?:[-–—:,]\s*)?(?:for|about|regarding|on|of|that|saying|re:?)\s+/i, '').trim()
  rest = rest.replace(/^[-–—:,]\s*/, '').replace(/\s+(?:please|pls|now|for me)\s*[.!?]*$/i, '').replace(/[.!?]+$/, '').trim()
  const place = rest.replace(/^(?:at|in|near|on|by|from)\s+(?:the\s+)?/i, '')
  const leftover = areasIn(place).reduce((remaining, area) => remaining.replace(area.pattern, ' '), place).replace(/[\s,·.&-]+|\band\b/gi, '')
  if (place !== rest && areasIn(place).length && !leftover) return ''
  return rest
}

// Records.
const STRONG_DATA = /\b(?:how many|how much|number of|count|total|list|show|display|overdue|pending|waiting|status|statuses|late|expired|expiring|raised|logged|reported|closed|who has|who owns|breakdown|by (?:person|owner|contractor|area|zone|status|priority))\b|\bopen (?:ones|items|records|observations|permits|ncrs|incidents|actions|findings)\b|\b(?:is|are) (?:still )?open\b|\bstill open\b|\bwhich (?:permits|records|observations|ncrs|incidents|ones)\b|எத்தனை|காட்டு|பட்டியல்|evlo|ethana|kaattu|list pannu/i
const FOCUS_DATA = /\b(?:how many|how much|number of|count|total|list|show|display|open|closed|overdue|pending|waiting|status|late|due|expir\w*|recent|latest|this month|last month|this week|last week|today|yesterday|who has|most|breakdown|records?|items?|ones|them|those)\b|எத்தனை|காட்டு|evlo|ethana|kaattu/i
const COUNT = /\b(?:how many|how much|number of|count|total|tally)\b|எத்தனை|evlo|evvalavu|ethana|ethanai/i
const GROUP = /\bwho (?:has|have|owns|holds) (?:the )?most\b|\bwhich (?:person|owner|contractor|company|team|area|zone|block|location|work party) (?:has|have)\b|\b(?:by|per) (?:person|owner|people|contractor|company|work party|team|area|zone|block|location|status|priority|risk|permit type|type)\b|\bbreak ?down\b|\btop (?:contractors?|people|owners?|areas?|zones?)\b|யாரிடம் அதிக|yaar kitta adhigam|yaarukku adhigam/i
const COMPARE = /\b(?:compare|compared|comparison|vs\.?|versus|against last month|than last month|month on month|month-on-month|this month and last month|last month and this month|from last month|trend)\b|ஒப்பிடு|compare pannu/i
const CHANGES = /\bwhat(?:'s| has| have)? (?:changed|happened|moved|been updated)\b|\bany changes\b|\bchanges (?:since|today|this week|yesterday|in the last)\b|\bwhat'?s new\b|\bsince yesterday\b|\brecent (?:activity|changes|updates)\b|\blatest (?:activity|changes|updates)\b|என்ன மாறியது|மாற்றங்கள்|enna maari|enna change/i
const OVERDUE_ANY = /\b(?:overdue|past due|past (?:their|its) (?:due )?date|running late)\b|தாமத|late aana/i
const WAITING_ME = /\b(?:waiting (?:for|on) me|my (?:approvals?|actions?|signatures?|sign-?offs?|tasks?|to-?do(?: list)?|queue|pending(?: items)?)|need(?:s|ing)? my (?:approval|signature|action|sign-?off)|for me to (?:approve|sign|close|check|verify|act on)|what can i (?:approve|sign|close|act on)|pending (?:with|on|for) me|on my plate|awaiting me)\b|எனக்காக காத்திருக்|ennoda approval|enakku wait/i
const WORKFORCE = /\bwho(?:'s| is| are)? (?:on site|on the site|inside|in the site|working today)\b|\b(?:on site|inside) (?:now|today|right now)\b|\bhead ?count\b|\bhow many (?:people|workers|men|labou?rers?|persons?) (?:are )?(?:on site|inside|today|working|here)\b|\bmanpower (?:today|now|on site)\b|உள்ளே எத்தனை|site-la evlo per|evlo per irukaanga/i

// Guidance, workflows, figures and the briefing.
const GUIDANCE_CUE = /\b(?:what (?:should|must|do) (?:i|we|they|you) (?:check|do|wear|look for|know|watch)|how (?:do|should|can|must|to) (?:i |we |you |they )?(?:safely )?\w+|how to\b|precautions?|safety (?:rules|measures|tips|checks|requirements|steps)|safe(?:ly| way| practice| working)|hazards? (?:of|in|when|with)|risks? (?:of|in|when|with)|dangers? of|rules? (?:for|on|about)|guidance|best practice|what (?:ppe|precautions|controls|checks)|ppe (?:for|needed|required)|before (?:starting|i start|we start|you start|work|the work|the lift|lifting|entry|entering|digging|welding|using|erecting)|checklist|tips? (?:for|on)|is it safe|tell me about|what is (?:a|an) |what are (?:the )?(?:rules|limits|requirements|steps|checks)|limits? for|requirements? for)\b|எப்படி|என்ன சரிபார்க்க|முன்னெச்சரிக்கை|பாதுகாப்பு|eppadi|epdi|enna check|safety tips/i
const PROCESS_CUE = /\b(?:who (?:can|should|will|must|has to|needs to|does|do|is allowed to|may|approves|closes|signs|checks|verifies|assigns|extends|investigates)|who's allowed|how (?:do|can|should) (?:i|we|you)|how to|what (?:is|are) the (?:steps|process|procedure|workflow|stages)|steps (?:to|for)|process (?:to|for)|procedure (?:to|for)|workflow|what happens (?:after|next|when|once)|next step|life ?cycle)\b|யார்|எப்படி|yaaru|yaar|eppadi|epdi/i
const PROCESS_WORDS = /\b(?:steps?|process|procedure|workflow|stages|life ?cycle|what happens)\b|படிகள்|நடைமுறை/i
const START_CUE = /\b(?:can|could|may|shall|should|are) (?:we|i|they|the team|the crew|my team|the gang)\s+(?:now\s+|still\s+|safely\s+|go ahead and\s+|be allowed to\s+)?(?:start|begin|do|carry on|continue|proceed|go ahead|work|enter|go (?:in|into|down)|use|lift|weld|dig|excavate|cut|grind|open|restart|resume)\b|\bis it (?:ok|okay|safe|fine|allowed) to\b|\b(?:allowed|ok|okay|safe) to (?:start|begin|work|enter|lift|weld|dig)\b|லாமா|start pannalaama|start panlaama|aarambikkalaama|thodangalaama|pannalaama|irangalaama|panlama|pannalama/i
const BRIEFING = /\bbrief(?:ing)?\b|\bwhat should (?:i|we) (?:do|fix|focus on|look at|check|prioriti[sz]e|deal with|worry about)\b(?!\s+(?:before|for|when|on|in|at|during|after|if|to|with|about)\b)|\bwhat needs (?:my |our |your )?attention\b|\bwhat(?:'s| is) (?:urgent|important|critical)\b|\banything urgent\b|\b(?:today'?s?|daily) (?:status|position|plan|summary|update|priorities)\b|\b(?:site|overall|current|project|live) (?:status|position|picture|summary|update)\b|\bwhere do we stand\b|\bhow (?:is|are) (?:the )?(?:site|project|things|we) (?:doing|today|looking|going)\b|\bstatus (?:today|now|update)\b|^(?:what'?s|what is) (?:the )?status\??$|^status\??$|\bsummar(?:y|ise|ize) (?:of )?(?:the )?(?:site|project|today|day)\b|\bpriorities\b|இன்றைய|இன்று (?:நான்|நாம்) என்ன|நிலை என்ன|inniki enna|innaiku enna|\b(?:ippo|ippa|inniku|innikku|innaikku|indru)\s+(?:enna|ennenna)\b|^(?:naan|naama|nama|naanga|naango)?\s*enna\s+pann(?:anum|anam|alaam|alam)\s*\??$|status enna|briefing kudu/i
const FORECAST = /\b(?:weather|forecast|rain(?:ing)?|temperature|wind speed)\b.*\b(?:tomorrow|today|tonight|this week|forecast|will it|going to|expected)\b|\b(?:will it|is it going to) (?:rain|be windy|storm)\b|நாளை மழை|naalai mazhai/i
const CHECKLIST = /\bcheck ?list\b|\ball (?:the )?checks\b|\bfull list of checks\b|சரிபார்ப்புப் பட்டியல்/i
const EXPLAIN_STRONG = /\b(?:work(?:ed|s)? out|calculat\w*|comput\w*|formula|explain\w*|mean(?:s|ing)?|defin\w*|derived|measured|counted|arrive[sd]? at)\b|கணக்கி|eppadi calculate|eppadi count/i
const EXPLAIN_SOFT = /^(?:what(?:'s| is| are)|why (?:is|are|was)|how (?:is|are|was)|is|are)\b/i
const RATE_FIGURES = new Set(['compliance', 'inspectionRate', 'safetyScore', 'frequencyRate', 'severityRate', 'closureRate', 'manHours'])
const RECORD_ACTION = /^(?:(?:please|pls|kindly)\s+)?(?:(?:can|could|would|will) you\s+(?:please\s+)?)?(?:approve|close|sign(?: off)?|reject|extend|cancel|suspend|resume|verify|assign|hand ?back|activate|submit|issue|start|complete|reopen|re-open)\b|\bwho (?:can|should|will|must|has to|needs to|is allowed to|may) (?:approve|close|sign|reject|extend|cancel|suspend|resume|verify|assign|hand ?back|activate|submit|issue|start|complete|check)\b|\bhow (?:do|can|should) (?:i|we) (?:approve|close|sign|reject|extend|cancel|suspend|resume|verify|assign|hand ?back|activate|submit|issue|start|complete)\b/i

const ASPECTS = [
  ['checklist', CHECKLIST],
  ['ppe', /\bppe\b|\bwhat (?:do|should|must) (?:i|we|they|you) wear\b|\bprotective (?:equipment|gear|clothing)\b|\bwear\b|பாதுகாப்பு உபகரண|enna podanum/i],
  ['stop', /\bwhen (?:should|do|must) (?:i|we|you) stop\b|\bstop[- ]work\b|\bwhen to stop\b|\bstop (?:the )?(?:job|work)\b|நிறுத்த|niruthanum/i],
  ['permit', /\b(?:do (?:i|we) need|is there|which|what) (?:a |any )?permits?\b|\bpermits? (?:needed|required)\b|\bneed a permit\b|அனுமதி தேவையா|permit venuma/i],
]
const aspectIn = (text) => ASPECTS.find(([, pattern]) => pattern.test(text))?.[0] ?? null

// Follow-ups to the last answer.
const ORDINALS_EN = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, fifth: 4, '5th': 4, sixth: 5, '6th': 5, last: -1 }
const ORDINALS_LOCAL = [[/முதல்|முதலாவது|\bmudhal\b|\bmodhal\b/i, 0], [/இரண்டாவது|\brendavadhu\b|\brendaavadhu\b/i, 1], [/மூன்றாவது|\bmoonavadhu\b|\bmoonaavadhu\b/i, 2], [/நான்காவது|\bnaalavadhu\b/i, 3], [/கடைசி|\bkadaisi\b/i, -1]]
const THOSE = /^(?:ok(?:ay)?\s+|and\s+|then\s+)?(?:show|list|give|open|display|see)\s+(?:me\s+)?(?:those|them|these|all of them|the list|all)\b|^(?:those|them|which ones|which are they|what are they|list them|show them)\b|\bwhich (?:ones|are they)\b|அவற்றைக் காட்டு|அவை என்ன|adha kaattu|andha list/i
const MORE = /^(?:show\s+|see\s+|give\s+(?:me\s+)?)?(?:more|the rest|next(?:\s+(?:page|ones|few))?|remaining)\b|\bshow more\b|innum kaattu|மேலும் காட்டு/i
const FOLLOW_LEAD = /^(?:and|what about|how about|same for|now|also|then|ok(?:ay)?|for)\b/i
const PERIOD_WORDS = /\b(?:this|last|previous|past)\s+(?:month|week)\b|\b(?:last|past|previous)\s+\d{1,3}\s+days?\b|\btoday\b|\byesterday\b|\btomorrow\b|\bsince yesterday\b|\b(?:in|for|during|of)\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+20\d\d)?\b|இந்த மாதம்|போன மாதம்|கடந்த மாதம்|pona maasam|indha maasam/gi

const ERRAND = /^(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|please\s+|pls\s+)?(?:book|order|buy|purchase|pay|call|phone|ring|text|e-?mail|remind me|play|sing|tell me a joke|find me|get me)\b/i

function ordinalIn(text) {
  const lower = text.toLowerCase().trim()
  const english = lower.match(/\b(?:the\s+)?(first|second|third|fourth|fifth|sixth|last|1st|2nd|3rd|4th|5th|6th)\s+(?:one|record|item|entry|permit|observation|ncr|incident|inspection|row)\b/)
    ?? lower.match(/^(?:and\s+|what about\s+|open\s+|show\s+(?:me\s+)?|tell me about\s+)?(?:the\s+)?(first|second|third|fourth|fifth|sixth|last|1st|2nd|3rd|4th|5th|6th)(?:\s+one)?\s*[?.!]*$/)
  if (english) return ORDINALS_EN[english[1]]
  const numbered = lower.match(/\b(?:number|no\.?|item|#)\s*(\d{1,2})\b/)
  if (numbered) return Number(numbered[1]) - 1
  if (wordCount(text) <= 5) for (const [pattern, index] of ORDINALS_LOCAL) if (pattern.test(text)) return index
  return null
}

function groupKey(text, type) {
  if (/contractor|company|work party|subcontract|ஒப்பந்த/i.test(text)) return 'party'
  if (/\b(?:area|zone|block|location|where)\b|பகுதி/i.test(text)) return 'area'
  if (/\b(?:status|stage)\b|நிலை/i.test(text)) return 'status'
  if (/\b(?:priority|risk|severity)\b/i.test(text)) return 'priority'
  if (type === 'permit' && /\b(?:permit type|type of permit|type)\b/i.test(text)) return 'permitType'
  if (/break ?down/i.test(text)) return 'status'
  return 'owner'
}

// ---------- Record references ----------

const PREFIX_TYPES = new Map()
for (const [type, register] of Object.entries(registers)) {
  const prefix = String(register.prefix ?? '').toUpperCase()
  if (prefix && type !== 'project' && !PREFIX_TYPES.has(prefix)) PREFIX_TYPES.set(prefix, type)
}
const CODE_PATTERN = new RegExp(`\\b(${[...PREFIX_TYPES.keys()].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')})-(\\d{4})-(\\d{1,5})\\b`, 'gi')

function codesIn(text) {
  const out = []
  for (const match of String(text).matchAll(CODE_PATTERN)) {
    const prefix = match[1].toUpperCase()
    const code = `${prefix}-${match[2]}-${match[3]}`
    if (!out.some((item) => item.code === code)) out.push({ code, prefix, year: match[2], number: Number(match[3]), type: PREFIX_TYPES.get(prefix) })
  }
  return out
}

function findRecord(records, reference) {
  return records.find((record) => String(record.code).toUpperCase() === reference.code)
    ?? records.find((record) => {
      const [prefix, year, number] = String(record.code).toUpperCase().split('-')
      return prefix === reference.prefix && year === reference.year && Number(number) === reference.number
    })
    ?? null
}

// ---------- Context ----------

function previousContext(history) {
  if (!Array.isArray(history)) return null
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index]
    if (message?.role !== 'assistant') continue
    const context = message.meta?.context
    return context && typeof context === 'object' ? context : null
  }
  return null
}

function buildContext({ message, language, dashboard, records, documents, projectName, focusType, ownerName, page, history, now, role, roleLabel, personName, canView, canCreate }) {
  const text = String(message ?? '').trim()
  const when = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date(now ?? Date.now())
  const view = typeof canView === 'function' ? canView : () => true
  const visible = (Array.isArray(records) ? records : []).filter((record) => record && view(record.type))
  return {
    text,
    lower: text.toLowerCase(),
    lang: detectLanguage(text, language),
    now: when,
    today: isoDay(when),
    records: visible,
    documents: (Array.isArray(documents) ? documents : []).filter((doc) => doc && doc.id),
    dashboard: dashboard ?? null,
    stats: dashboard?.stats ?? null,
    report: dashboard?.monthlyReport ?? null,
    projectName: projectName || 'the selected project',
    focusType: focusType && registers[focusType] && view(focusType) ? focusType : null,
    page: typeof page === 'string' ? page : null,
    pageFocus: pageType(page),
    ownerName: ownerName || '',
    personName: personName || '',
    role: role || null,
    roleLabel: roleLabel || (role ? labelForRole(role) : ''),
    canView: view,
    canCreate: typeof canCreate === 'function' ? canCreate : null,
    previous: previousContext(history),
  }
}

/** Every reply carries the language, the records it used, the next actions and how it was worked out. */
function finish(ctx, result) {
  const meta = result.meta ?? {}
  return {
    content: result.content,
    meta: {
      language: ctx.lang,
      sources: meta.sources ?? [],
      suggestedActions: meta.suggestedActions ?? [],
      ...(meta.proposal !== undefined ? { proposal: meta.proposal } : {}),
      ...(meta.focusType ? { focusType: meta.focusType } : {}),
      ...(meta.steps?.length ? { steps: meta.steps } : {}),
      ...(meta.references?.length ? { references: meta.references } : {}),
      ...(meta.ask ? { ask: meta.ask } : {}),
      engine: 'rules',
      ...(meta.context ? { context: meta.context } : {}),
    },
  }
}

// ---------- Planning ----------

const greetingActions = (ctx) => (ctx.report ? reportActions() : [
  { label: 'Today’s briefing', action: 'prompt', prompt: 'What should I do today?' },
  { label: 'Permit status', action: 'prompt', prompt: 'Show permit status' },
  { label: 'Safety checks for a job', action: 'prompt', prompt: 'What should I check before hot work?' },
])

// The guidance topic a question is about, or null (bestTopic returns the search hit with its topic).
const topicFor = (query, prefer = {}) => bestTopic(query, { prefer })?.topic ?? null

// Question words around an aspect ("what PPE is needed for …"), dropped so the search sees the job itself.
const ASPECT_WORDS = /\b(?:what|which|is|are|do|does|did|i|we|you|they|need|needs|needed|required|require|to|wear|wearing|ppe|personal|protective|equipment|gear|clothing|for|the|a|an|when|should|must|stop|stopping|permit|permits|checklist|check list|of|there|any|during|while|doing|tell|me|about)\b|[?.!,]/gi

function guidanceFor(ctx, text, prefer = {}) {
  const aspect = aspectIn(text)
  const focused = aspect ? text.replace(ASPECT_WORDS, ' ').replace(/\s+/g, ' ').trim() : ''
  const preferred = aspect ? { permitType: prefer.permitType } : prefer
  const topic = (focused && topicFor(focused, preferred)) || topicFor(text, preferred)
  if (!topic) return null
  return guidanceAnswer(ctx, topic, { aspect })
}

/** Strip places, dates and "can we start" words, so the knowledge search sees only the work itself. */
function workWords(text) {
  return String(text)
    .replace(PERIOD_WORDS, ' ')
    .replace(/\b(?:block|zone|deck|level|floor|tower|gate|sump|pier|bay|grid|wing)\s*[-#:]?\s*(?:\d{1,3}[a-z]?|[a-z]\d{0,2})\b/gi, ' ')
    .replace(/\b(?:can|could|may|shall|should|we|i|they|start|begin|today|tomorrow|now|near|at|in|on|the|a|an|is it|ok|okay|safe|allowed|to)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function followUp(ctx, previous, named) {
  const document = documentFollowUp(ctx, previous, { guidance: GUIDANCE_CUE.test(ctx.text) })
  if (document) return document
  const { text } = ctx
  const short = wordCount(text) <= 8
  const codes = Array.isArray(previous.codes) ? previous.codes : []

  if (previous.intent === 'choose-checklist') {
    const permitType = permitTypeIn(text)
    if (permitType) return checklistAnswer(ctx, permitType)
  }
  const ordinal = codes.length ? ordinalIn(text) : null
  if (ordinal !== null && ordinal !== undefined) {
    const code = ordinal < 0 ? codes.at(-1) : codes[ordinal]
    const record = code ? ctx.records.find((item) => item.code === code) : null
    if (record) return recordAnswer(ctx, record)
  }
  if (codes.length && THOSE.test(text)) {
    const listed = codesAnswer(ctx, codes)
    if (listed) return listed
  }
  if (!codes.length && THOSE.test(text) && ['records', 'group', 'list', 'compare', 'changes', 'overdue', 'waiting'].includes(previous.intent)) {
    const content = ctx.lang === 'ta' ? 'என் முந்தைய பதிலில் காட்ட பதிவுகள் எதுவும் இல்லை.' : ctx.lang === 'tanglish' ? 'En munnaadi answer-la kaatta records edhuvum illa.' : 'My last answer had no records to list.'
    return reply(content, { focusType: previous.type ?? null, context: previous })
  }
  // "Show me those" after report figures: the report has totals, not a list, so say where the list will come from.
  if (!codes.length && THOSE.test(text) && previous.intent === 'report' && ctx.report) {
    const month = monthName(ctx.report.month)
    const type = SECTION_REGISTER[previous.section] ?? null
    const label = type ? labelOf(type) : ''
    const content = ctx.lang === 'ta'
      ? `${month} மாதாந்திர பாதுகாப்பு அறிக்கையில் மொத்த எண்கள் மட்டுமே உள்ளன; தனித்தனிப் பட்டியல் இல்லை.${label ? ` அவற்றை ${label} பதிவேட்டில் பதிவு செய்தால், நான் பட்டியலிட்டு ஒவ்வொன்றையும் பின்தொடர முடியும்.` : ''}`
      : ctx.lang === 'tanglish'
        ? `${month} monthly safety report-la total figures mattum dhaan irukku, list illa.${label ? ` Avangala ${label} register-la log pannina, naan list panni ovvonnaiyum follow up pannuven.` : ''}`
        : `The ${month} monthly safety report gives totals, not a list, so there is nothing to show one by one.${label ? ` Once they are logged in the ${label} register, I can list them and follow each one up.` : ''}`
    const nav = type ? navKeyFor(type) : null
    return reply(content, {
      focusType: null,
      suggestedActions: [...(nav ? [{ label: `Open ${label}`, action: 'navigate', target: nav }] : []), ...reportActions().slice(0, 1)],
      context: previous,
    })
  }
  if (!codes.length && short && ordinalIn(text) !== null) {
    const content = ctx.lang === 'ta' ? 'என் முந்தைய பதிலில் தேர்ந்தெடுக்கப் பட்டியல் எதுவும் இல்லை. முதலில் பதிவுகளைக் கேளுங்கள்.' : ctx.lang === 'tanglish' ? 'En munnaadi answer-la select panna list edhuvum illa. Mudhalla records-a kelunga.' : 'My last answer had no list to pick from. Ask for the records first, for example “Show open observations”.'
    return reply(content, { focusType: previous.type ?? null, context: previous })
  }
  if (previous.intent === 'records' && previous.type && MORE.test(text) && short) {
    return registerAnswer(ctx, previous.type, previous.query ?? '', { page: (Number(previous.page) || 0) + 1 })
  }
  if (['guidance', 'mixed', 'checklist'].includes(previous.intent) && short) {
    const aspect = aspectIn(text)
    if (aspect === 'checklist' && previous.permitType) return checklistAnswer(ctx, previous.permitType)
    const topic = previous.topicId ? topicById(previous.topicId) : null
    if (aspect && topic) return guidanceAnswer(ctx, topic, { aspect })
  }
  // A message that names its own permit type ("Can we start excavation near Block 1?") asks something new.
  if (previous.intent === 'process' && previous.type && short && !permitTypeIn(text)) {
    const verb = stepVerbIn(text)
    if (verb) return processAnswer(ctx, previous.type, verb, { asksWho: /\bwho\b|யார்|yaar/i.test(text), after: /\bafter\b|பிறகு|apram/i.test(text) })
  }
  const period = short ? periodIn(text, ctx.today) : null
  if (period && previous.intent === 'report') return reportPeriodFollowUp(ctx, previous, period)
  const sameRegister = !named || named === previous.type
  if (period && sameRegister && previous.type && ['records', 'group', 'compare', 'changes'].includes(previous.intent)) {
    const query = `${String(previous.query ?? '').replace(PERIOD_WORDS, ' ')} ${text}`.replace(/\s+/g, ' ').trim()
    if (!ctx.canView(previous.type)) return accessDenied(ctx, previous.type)
    if (previous.intent === 'group') return groupAnswer(ctx, previous.type, query, previous.key)
    if (previous.intent === 'compare') return compareAnswer(ctx, previous.type, query)
    if (previous.intent === 'changes') return changesAnswer(ctx, { type: previous.type, text: query })
    return registerAnswer(ctx, previous.type, query, { wantsCount: COUNT.test(String(previous.query ?? '')) || COUNT.test(text) })
  }
  if (named && named !== previous.type && short && ['records', 'group', 'compare'].includes(previous.intent) && (FOLLOW_LEAD.test(text) || wordCount(text) <= 3)) {
    if (!ctx.canView(named)) return accessDenied(ctx, named)
    const query = `${previous.query ?? ''} ${text}`.trim()
    if (previous.intent === 'group') return groupAnswer(ctx, named, query, previous.key === 'permitType' && named !== 'permit' ? 'owner' : previous.key)
    if (previous.intent === 'compare') return compareAnswer(ctx, named, query)
    return registerAnswer(ctx, named, query, { wantsCount: COUNT.test(String(previous.query ?? '')) || COUNT.test(text) })
  }
  return null
}

function plan(ctx) {
  const { text, previous, report } = ctx
  if (!text) return greetingAnswer(ctx, greetingActions(ctx))

  // 1. A draft waiting for its next detail.
  if (previous?.intent === 'draft' && previous.draft) {
    if (CANCEL.test(text) && wordCount(text) <= 4) return cancelDraft(ctx)
    const pendingField = (registers[previous.draft.type]?.fields ?? []).find((field) => field.key === previous.draft.pending)
    const answersOption = pendingField?.options?.some((option) => text.toLowerCase().includes(option.toLowerCase())) || /^\d{1,2}$/.test(text)
    const newQuestion = !answersOption && (/\?\s*$/.test(text) || (QUESTION.test(text) && wordCount(text) >= 4 && previous.draft.pending !== 'name'))
    if (!wantsCreate(text) && !newQuestion) return continueDraft(ctx, previous.draft, text)
  }

  // 2. Drafting a record.
  if (wantsCreate(text)) {
    const type = createTypeIn(text)
    return startDraft(ctx, type, draftName(text, type), text)
  }

  // 3. Attachments.
  const attachments = extractAttachments(text)
  if (attachments.docs.length || attachments.images.length) return attachmentReply(ctx, attachments)

  // 4. Greetings and thanks.
  if (GREETING.test(text) && text.length < 25) return greetingAnswer(ctx, greetingActions(ctx))
  if (THANKS.test(text) && text.length < 30) return thanksAnswer(ctx)
  // A bare "ok" or "got it" only acknowledges the last answer.
  if (/^(?:ok(?:ay)?|k|fine|sure|alright|right|got it|noted|sari|seri|சரி)[.!]*$/i.test(text.trim())) {
    const content = ctx.lang === 'ta' ? 'சரி. வேறு ஏதாவது வேண்டுமானால் கேளுங்கள்.' : ctx.lang === 'tanglish' ? 'Sari. Vera edhavadhu venum-na kelunga.' : 'Okay. Ask me whenever you need anything else.'
    return reply(content, { context: { intent: 'thanks' } })
  }

  const named = registerInText(text, { generic: false }) ?? (STRONG_DATA.test(text) ? registerInText(text) : null)

  // 5. Follow-ups to the last answer.
  if (previous) {
    const answer = followUp(ctx, previous, named)
    if (answer) return answer
  }

  // 5b. Uploaded Downloads documents: search by topic or section, answer from their text, or hand over a reference.
  const documentAnswer = planDocumentQuestion(ctx, { guidance: GUIDANCE_CUE.test(text) })
  if (documentAnswer) return documentAnswer

  // 6. A record named by its reference.
  const references = codesIn(text)
  if (references.length) {
    const found = references.map((reference) => ({ reference, record: findRecord(ctx.records, reference) }))
    const hidden = found.find(({ reference, record }) => !record && reference.type && !ctx.canView(reference.type))
    if (hidden) return accessDenied(ctx, hidden.reference.type)
    const known = found.filter(({ record }) => record)
    if (!known.length) return recordNotFound(ctx, references[0].code, references[0].type)
    if (known.length > 1) return codesAnswer(ctx, known.map(({ record }) => record.code), { fromLast: false })
    const { record } = known[0]
    if (RECORD_ACTION.test(text)) return actionOnRecordAnswer(ctx, record, stepVerbIn(text))
    return recordAnswer(ctx, record)
  }

  // 7. A company permit checklist.
  if (CHECKLIST.test(text)) {
    const permitType = permitTypeIn(text)
    if (permitType) return checklistAnswer(ctx, permitType)
    if (/\bpermit\b|அனுமதி/i.test(text) || !topicFor(text)) {
      const options = permitTypeNames()
      const question = ctx.lang === 'ta' ? 'எந்த அனுமதியின் சரிபார்ப்புப் பட்டியல்?' : ctx.lang === 'tanglish' ? 'Endha permit-oda checklist venum?' : 'Which permit’s checklist do you need?'
      return reply(question, { ask: { question, options }, context: { intent: 'choose-checklist' } })
    }
  }

  // 8. A figure explained.
  const figure = figureIn(text)
  if (figure && (EXPLAIN_STRONG.test(text) || (EXPLAIN_SOFT.test(text) && RATE_FIGURES.has(figure)))) {
    const answer = explainAnswer(ctx, figure)
    if (answer) return answer
  }

  // 9. What is waiting for the caller's role.
  if (WAITING_ME.test(text)) {
    const answer = waitingForRoleAnswer(ctx, stepVerbIn(text))
    if (answer) return answer
  }

  // 10. A workflow: who does a step, or the steps in order.
  const verb = stepVerbIn(text)
  if (PROCESS_CUE.test(text) && (verb || PROCESS_WORDS.test(text))) {
    const permitType = permitTypeIn(text)
    const type = named ?? (permitType ? 'permit' : null) ?? ctx.focusType ?? ctx.pageFocus
    if (type && processFor(type)?.steps.length) {
      const answer = processAnswer(ctx, type, verb, { permitType: type === 'permit' ? permitType : null, asksWho: /\bwho\b|யார்|yaar/i.test(text), after: /\bafter\b|\bonce\b|பிறகு|apram/i.test(text) })
      if (answer) return answer
    }
  }

  // 11. "Can we start …?": the permit, the records for the place, and the checks.
  if (START_CUE.test(text)) {
    const work = workWords(text)
    let permitType = permitTypeIn(text)
    let topic = topicFor(work || text, permitType ? { permitType } : {})
    if (!permitType && topic?.permitType) permitType = topic.permitType
    if (permitType) {
      if (topic && topic.permitType && topic.permitType !== permitType) topic = topicFor(permitType, { permitType }) ?? topic
      return mixedAnswer(ctx, { permitType, topic, areas: areasIn(text), period: periodIn(text, ctx.today) })
    }
  }

  // 12. This month against last month, and what changed.
  if (COMPARE.test(text) && named) return ctx.canView(named) ? compareAnswer(ctx, named, text) : accessDenied(ctx, named)
  if (CHANGES.test(text)) {
    if (named && !ctx.canView(named)) return accessDenied(ctx, named)
    return changesAnswer(ctx, { type: named, text })
  }

  // 13. The monthly safety report, when a question names the month or the report.
  if (report && NAMES_MONTHLY_REPORT.test(text) && !/\bdaily\b|\bdlr\b/i.test(text)) {
    const answer = reportReply(ctx, reportSectionFor(text) ?? 'all', 1)
    if (answer) return answer
  }

  // 14. Today's briefing.
  if (BRIEFING.test(text)) {
    if (report && !ctx.records.length) {
      const answer = reportReply(ctx, 'all', 0)
      if (answer) return { ...answer, meta: { ...answer.meta, context: { intent: 'briefing', codes: [] } } }
    }
    return briefingAnswer(ctx)
  }

  // 15. Records of one register.
  let dataType = named
  if (!dataType && FOCUS_DATA.test(text) && !GUIDANCE_CUE.test(text)) {
    const followsRecords = previous?.type && ['records', 'group', 'compare', 'list', 'record'].includes(previous.intent) && wordCount(text) <= 8
    dataType = ctx.focusType ?? (followsRecords ? previous.type : null) ?? ctx.pageFocus
  }
  if (dataType) {
    // "What should a toolbox talk on hot work cover?" asks for guidance on the job, not the monthly training
    // figures, even though "toolbox talk" also names a register.
    if (named === 'toolbox_talk' && !FOCUS_DATA.test(text)) {
      const talk = toolboxTalkFor(text)
      const topic = talk?.topicId ? topicById(talk.topicId) : null
      if (topic) return guidanceAnswer(ctx, topic)
    }
    if (named && (GUIDANCE_CUE.test(text) || ['permit', 'ppe', 'stop'].includes(aspectIn(text))) && !STRONG_DATA.test(text)) {
      const answer = guidanceFor(ctx, text, { register: named, permitType: permitTypeIn(text) })
      if (answer) return answer
    }
    if (!ctx.canView(dataType)) return accessDenied(ctx, dataType)
    if (report && FOCUS_SECTION[dataType] && !ctx.records.some((record) => record.type === dataType)) {
      const answer = reportReply(ctx, FOCUS_SECTION[dataType], 0)
      if (answer) return { ...answer, meta: { ...answer.meta, focusType: dataType } }
    }
    if (registers[dataType]) {
      if (GROUP.test(text)) return groupAnswer(ctx, dataType, text, groupKey(text, dataType))
      return registerAnswer(ctx, dataType, text, { wantsCount: COUNT.test(text) })
    }
  }

  // 16. Topics the monthly report covers and the live registers cannot answer yet.
  if (report && !/\brisk (?:rating|score|level)\b/i.test(text)) {
    const section = reportSectionFor(text)
    const live = section && section !== 'all' ? ctx.records.filter((record) => SECTION_TYPES[section]?.includes(record.type)).length : 0
    if (section && (ABOUT_REPORT.test(text) || section === 'score' || (live === 0 && REPORT_DATA_CUE.test(text)))) {
      const answer = reportReply(ctx, section, live)
      if (answer) return answer
    }
  }

  // 17. Everything overdue, and who is on site.
  if (OVERDUE_ANY.test(text) && !GUIDANCE_CUE.test(text)) return overdueAnswer(ctx)
  if (WORKFORCE.test(text)) {
    if (!ctx.canView('worker')) return accessDenied(ctx, 'worker')
    if (report && !ctx.records.some((record) => record.type === 'worker')) {
      const answer = reportReply(ctx, 'workforce', 0)
      if (answer) return answer
    }
    return registerAnswer(ctx, 'worker', `${text} inside`, { wantsCount: true })
  }

  // 18. Errands outside SANTRA ("can you book me a taxi?"): say so plainly rather than answer from a stray word.
  if (ERRAND.test(text) && !named) return unknownAnswer(ctx, [], { request: true })

  // 19. Safety guidance. Biggie holds no forecasts, so a forecast question gets the bad-weather checks instead.
  if (FORECAST.test(text)) {
    const topic = topicById('weather')
    if (topic) {
      const answer = guidanceAnswer(ctx, topic)
      const lead = ctx.lang === 'ta' ? 'என்னிடம் வானிலை முன்னறிவிப்பு இல்லை; வேலைக்கு முன் உள்ளூர் முன்னறிவிப்பைப் பாருங்கள்.' : ctx.lang === 'tanglish' ? 'Ennaala weather forecast solla mudiyaadhu; velaikku munnaadi local forecast paarunga.' : 'I don’t have weather forecasts: check the local forecast before the work. What to do in bad weather:'
      return reply(`${lead}\n\n${answer.content}`, answer.meta)
    }
  }
  const bareWord = /^(?:high|low|medium|critical|yes|no|ok(?:ay)?|open|closed|done|fine|sure|hmm+|right)[.!?]*$/i.test(text.trim())
  const guidance = bareWord ? null : guidanceFor(ctx, text, { register: named, permitType: permitTypeIn(text) })
  if (guidance) return guidance

  // 20. Nothing fits: say so, and offer the nearest topics (none for a single bare word such as "High").
  const nearest = bareWord ? [] : searchKnowledge(text, { kinds: ['guidance'], limit: 3 }).filter((hit) => hit.titleHits > 0 && hit.score >= 3).map((hit) => topicById(hit.topicId ?? hit.id)).filter(Boolean)
  return unknownAnswer(ctx, nearest)
}

/**
 * Biggie's built-in answer to one message. Only the records passed in are used — the caller has already
 * limited them to what the person may see — and nothing leaves the server.
 *
 * Returns { content, meta } where meta carries language, sources, suggestedActions, proposal?, focusType?,
 * steps?, references?, ask?, engine: 'rules' and context (what the next message can follow up on).
 */
export function generateAiReply({
  message, language = 'auto', dashboard = null, records = [], documents = [], projectName = 'the selected project', focusType = null, ownerName = '',
  page = null, history = [], now = new Date(), role = null, roleLabel = '', personName = '', canView = null, canCreate = null,
} = {}) {
  const ctx = buildContext({ message, language, dashboard, records, documents, projectName, focusType, ownerName, page, history, now, role, roleLabel, personName, canView, canCreate })
  return finish(ctx, plan(ctx))
}
