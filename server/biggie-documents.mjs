// Biggie's view of the documents uploaded into Downloads: find them by section, title, description,
// file name or the words in their extracted text, answer questions from their content, and hand
// over clickable references (Open / Download) without needing the exact file name.
//
// Pure functions over the documents the chat route loaded for the caller's project and role. The
// extracted text is quoted as stored; figures are never counted or invented here.
import { contentKeys, editDistance, normaliseText } from './biggie-knowledge.mjs'

export const DOWNLOAD_SECTIONS = {
  'work-permits': {
    label: 'Work Permits', navKey: 'downloads-work-permits',
    words: ['work permit', 'work permits', 'permit', 'permits', 'ptw', 'permit to work', 'form', 'template', 'hot work', 'lifting', 'height work', 'excavation', 'electrical', 'confined space', 'night work'],
  },
  checklists: {
    label: 'Site Inspection Checklists', navKey: 'downloads-checklists',
    words: ['checklist', 'check list', 'inspection', 'gondola', 'mivan', 'rccb', 'elcb', 'earth pit', 'labour camp', 'site inspection'],
  },
  audits: {
    label: 'Rapid Safety Audit Reports', navKey: 'downloads-audits',
    words: ['audit', 'rapid safety audit', 'audit report', 'housekeeping', 'electrical inspection'],
  },
  'worker-fitness': {
    label: 'Worker Fitness', navKey: 'downloads-worker-fitness',
    words: ['fitness', 'worker fitness', 'medical', 'screening', 'height fitness', 'fitness form'],
  },
  coshh: {
    label: 'Hazardous Substances (COSHH)', navKey: 'downloads-coshh',
    words: ['coshh', 'hazardous substance', 'hazardous substances', 'chemical', 'chemicals', 'substance', 'sds', 'msds', 'risk assessment'],
  },
  monthly: {
    label: 'Monthly Reporting', navKey: 'downloads-monthly',
    words: ['monthly report', 'monthly safety report', 'safety report', 'monthly reporting', 'monthly', 'report', 'score card', 'scorecard', 'performance report', 'safety data'],
  },
}

const DEFAULT_SECTION = { label: 'Downloads', navKey: 'downloads', words: [] }

export function downloadSectionLabel(sectionId) {
  return (DOWNLOAD_SECTIONS[sectionId] ?? DEFAULT_SECTION).label
}

function sectionFor(doc) {
  return DOWNLOAD_SECTIONS[doc?.sectionId] ?? { label: String(doc?.sectionId || 'Downloads'), navKey: 'downloads', words: [] }
}

function pageSectionFor(page) {
  if (typeof page !== 'string') return null
  const key = page.trim().toLowerCase()
  if (!key.startsWith('downloads-')) return null
  const sectionId = key.slice('downloads-'.length)
  return DOWNLOAD_SECTIONS[sectionId] ? sectionId : null
}

function inferSectionFromText(text) {
  const lower = ` ${normaliseText(text)} `
  let best = null
  for (const [sectionId, info] of Object.entries(DOWNLOAD_SECTIONS)) {
    let score = 0
    for (const word of [info.label, ...(info.words ?? [])]) {
      const clean = normaliseText(word).trim()
      if (clean.length > 2 && lower.includes(` ${clean} `)) score = Math.max(score, clean.split(' ').length * 10 + clean.length)
      else if (clean.length > 4 && lower.includes(clean)) score = Math.max(score, clean.length)
    }
    if (score > 0 && (!best || score > best.score)) best = { sectionId, score }
  }
  return best?.sectionId ?? null
}

function resolveSectionId(value) {
  const raw = normaliseText(value).trim()
  if (!raw) return null
  const compact = raw.replace(/[^a-z0-9]+/g, '-')
  if (DOWNLOAD_SECTIONS[compact]) return compact
  for (const [sectionId, info] of Object.entries(DOWNLOAD_SECTIONS)) {
    const label = normaliseText(info.label)
    const idWords = normaliseText(sectionId.replace(/-/g, ' '))
    if (raw === label || raw === idWords || label.includes(raw) || raw.includes(label) || idWords.includes(raw)) return sectionId
    if ((info.words ?? []).some((word) => normaliseText(word) === raw)) return sectionId
  }
  return inferSectionFromText(value)
}

// ---------- Searchable index of one document ----------

const INDEX_CACHE = new WeakMap()

const DOC_STOP_WORDS = [
  'document', 'documents', 'doc', 'docs', 'file', 'files', 'upload', 'uploads', 'uploaded', 'download', 'downloads',
  'downloaded', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'txt', 'spreadsheet', 'copy', 'copies', 'attachment', 'attachments',
  'attached', 'library', 'send', 'share', 'give', 'open', 'view', 'find', 'locate', 'fetch', 'forward', 'provide', 'pull',
  'please', 'pls', 'kindly', 'hello', 'hi', 'biggie', 'thanks', 'thank', 'ok', 'okay', 'show', 'link', 'available', 'recent',
  'latest', 'current', 'stored', 'saved', 'project', 'section', 'content', 'contents', 'text', 'full', 'whole', 'exactly',
  'say', 'says', 'said', 'mention', 'mentions', 'mentioned', 'according', 'summarise', 'summarize', 'summary', 'read', 'explain',
  'contain', 'contains', 'mean', 'means', 'what', 'which', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'last', 'next',
  'previous', 'above', 'earlier', 'later', 'about', 'more', 'else', 'another', 'one', 'ones', 'thing', 'things', 'that', 'this',
  'these', 'those', 'here', 'there',
]
const DOC_STOP = new Set(DOC_STOP_WORDS.flatMap((word) => contentKeys(word)))

function queryKeysOf(text) {
  const seen = new Set()
  const keys = []
  for (const key of contentKeys(text)) {
    if (DOC_STOP.has(key) || seen.has(key)) continue
    seen.add(key)
    keys.push(key)
    if (keys.length >= 16) break
  }
  return keys
}

function indexOf(doc) {
  if (INDEX_CACHE.has(doc)) return INDEX_CACHE.get(doc)
  const section = sectionFor(doc)
  const title = String(doc.title ?? '')
  const description = String(doc.description ?? '')
  const fileName = String(doc.fileName ?? '')
  const titleKeys = new Set(contentKeys(title))
  const descriptionKeys = new Set(contentKeys(description))
  const fileNameKeys = new Set(contentKeys(fileName.replace(/[_.-]+/g, ' ')))
  const sectionKeys = new Set(contentKeys([section.label, ...(section.words ?? [])].join(' ')))
  const metaKeys = new Set([...titleKeys, ...fileNameKeys, ...sectionKeys])
  const text = typeof doc.text === 'string' ? doc.text : ''
  const lines = text ? text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 4000) : []
  const lineKeys = lines.map((line) => new Set(contentKeys(line)))
  const contentCounts = new Map()
  if (text) {
    for (const key of contentKeys(text.slice(0, 200_000))) contentCounts.set(key, (contentCounts.get(key) ?? 0) + 1)
  }
  const index = {
    section, titleKeys, descriptionKeys, fileNameKeys, sectionKeys, metaKeys, lines, lineKeys, contentCounts,
    normalizedTitle: normaliseText(title), normalizedDescription: normaliseText(description), normalizedFileName: normaliseText(fileName),
  }
  INDEX_CACHE.set(doc, index)
  return index
}

function documentNote(doc) {
  return String(doc?.textNote ?? doc?.note ?? doc?.extractionNote ?? '').trim()
}

const isBuiltinDocument = (doc) => Boolean(doc?.builtin)

/** Whether one stemmed query key is the same word, or a near spelling of one, as a key in `candidates`. */
function hasKeyOrNear(key, candidates) {
  if (candidates.has(key)) return true
  if (key.length < 5) return false
  const max = key.length >= 8 ? 2 : 1
  for (const candidate of candidates) {
    if (candidate === key || candidate.length < 4 || Math.abs(candidate.length - key.length) > max) continue
    if (editDistance(key, candidate, max) <= max) return true
  }
  return false
}

/** The matching key in `candidates` (exact or a near spelling), or null. */
function keyOrNear(key, candidates) {
  if (candidates.has(key)) return key
  if (key.length < 5) return null
  const max = key.length >= 8 ? 2 : 1
  for (const candidate of candidates) {
    if (candidate === key || candidate.length < 4 || Math.abs(candidate.length - key.length) > max) continue
    if (editDistance(key, candidate, max) <= max) return candidate
  }
  return null
}

function scoreDocument(doc, keys, rawQuery = '') {
  const index = indexOf(doc)
  let metaScore = 0
  let contentScore = 0
  const fields = new Set()
  for (const key of keys) {
    if (hasKeyOrNear(key, index.titleKeys)) { metaScore += 4; fields.add('title') }
    if (hasKeyOrNear(key, index.descriptionKeys)) { metaScore += 2; fields.add('description') }
    if (hasKeyOrNear(key, index.fileNameKeys)) { metaScore += 2.5; fields.add('fileName') }
    if (hasKeyOrNear(key, index.sectionKeys)) { metaScore += 1.25; fields.add('section') }
    // A misspelt word in the question ("confindd") still finds the document's own spelling in its text.
    let count = index.contentCounts.get(key) ?? 0
    if (!count) {
      const corrected = keyOrNear(key, index.titleKeys) ?? keyOrNear(key, index.descriptionKeys) ?? keyOrNear(key, index.fileNameKeys) ?? keyOrNear(key, index.sectionKeys)
      if (corrected) count = index.contentCounts.get(corrected) ?? 0
    }
    if (count) { contentScore += Math.min(3, 1 + Math.log2(count)); fields.add('content') }
  }
  const phrase = normaliseText(rawQuery).replace(/\s+/g, ' ').trim()
  if (phrase.length >= 4) {
    if (index.normalizedTitle && index.normalizedTitle.includes(phrase)) { metaScore += 5; fields.add('title') }
    else if (index.normalizedTitle.length >= 4 && phrase.includes(index.normalizedTitle)) { metaScore += 3; fields.add('title') }
    if (index.normalizedFileName && index.normalizedFileName.includes(phrase)) { metaScore += 3; fields.add('fileName') }
    if (index.normalizedDescription && index.normalizedDescription.includes(phrase)) { metaScore += 1.5; fields.add('description') }
  }
  return { document: doc, score: metaScore + contentScore, metaScore, contentScore, fields: [...fields] }
}

export function matchLines(doc, keys, limit = 5) {
  const index = indexOf(doc)
  if (!index.lines.length || !keys.length) return []
  const detailKeys = keys.filter((key) => !index.metaKeys.has(key))
  const searchKeys = detailKeys.length ? detailKeys : keys
  const scored = []
  for (let lineIndex = 0; lineIndex < index.lines.length; lineIndex += 1) {
    const lineSet = index.lineKeys[lineIndex]
    const hitKeys = searchKeys.filter((key) => lineSet.has(key))
    if (hitKeys.length) scored.push({ index: lineIndex, hits: hitKeys.length, hitKeys, text: index.lines[lineIndex] })
  }
  if (!scored.length) return []
  scored.sort((left, right) => right.hits - left.hits || left.index - right.index)
  const picked = []
  const covered = new Set()
  for (const item of scored) {
    if (picked.length >= limit) break
    const adjacent = picked.some((other) => Math.abs(other.index - item.index) <= 1)
    const addsNewKey = item.hitKeys.some((key) => !covered.has(key))
    if (adjacent && !addsNewKey) continue
    picked.push(item)
    for (const key of item.hitKeys) covered.add(key)
  }
  picked.sort((left, right) => left.index - right.index)
  return picked
}

export function searchDocumentMatches(documents, query = '', { keys = null, limit = 6, sectionId = null } = {}) {
  const pool = (Array.isArray(documents) ? documents : [])
    .filter((doc) => doc && doc.id && (!sectionId || doc.sectionId === sectionId))
  if (!pool.length) return []
  const searchKeys = (keys ?? queryKeysOf(query)).slice(0, 16)
  if (!searchKeys.length) {
    return pool.slice(0, limit).map((document) => ({ document, score: 1, metaScore: 0, contentScore: 0, fields: [], matchedLines: [] }))
  }
  const results = []
  for (const document of pool) {
    const scored = scoreDocument(document, searchKeys, query)
    if (scored.score <= 0) continue
    results.push({ ...scored, matchedLines: matchLines(document, searchKeys, 4).map((match) => match.text) })
  }
  results.sort((left, right) => (
    right.score - left.score
    || right.metaScore - left.metaScore
    || String(right.document.createdAt ?? '').localeCompare(String(left.document.createdAt ?? ''))
  ))
  return results.slice(0, limit)
}

// ---------- Separate project uploads from the built-in Downloads catalogue ----------

const UPLOAD_PREFERENCE = 0.75

function splitDocumentPools(documents) {
  const uploads = []
  const builtins = []
  for (const doc of (Array.isArray(documents) ? documents : [])) {
    if (!doc || !doc.id) continue
    if (isBuiltinDocument(doc)) builtins.push(doc)
    else uploads.push(doc)
  }
  return { uploads, builtins }
}

/**
 * Search uploaded documents first. Built-in Downloads files are a fallback: they are used only when
 * no uploaded document matches competitively, or when the request is not scoped to uploads. Set
 * `uploadsOnly` for "uploaded"/"library" scoping and project listings.
 */
/** How many of the query keys a document covers, in its metadata or its text (near spellings included). */
function matchedKeyCount(doc, keys) {
  if (!keys.length) return 0
  const index = indexOf(doc)
  const metaSets = [index.titleKeys, index.descriptionKeys, index.fileNameKeys]
  let count = 0
  for (const key of keys) {
    if ((index.contentCounts.get(key) ?? 0) > 0 || metaSets.some((set) => hasKeyOrNear(key, set))) {
      count += 1
      continue
    }
    const corrected = keyOrNear(key, index.titleKeys) ?? keyOrNear(key, index.descriptionKeys)
      ?? keyOrNear(key, index.fileNameKeys) ?? keyOrNear(key, index.sectionKeys)
    if (corrected && (index.contentCounts.get(corrected) ?? 0) > 0) count += 1
  }
  return count
}

function searchDocumentPools(pools, query, { keys = null, limit = 6, sectionId = null, uploadsOnly = false, minMeta = 0 } = {}) {
  const searchPool = (pool) => {
    if (!pool.length) return []
    const found = searchDocumentMatches(pool, query, { keys, limit: minMeta > 0 ? Math.min(24, limit * 3) : limit, sectionId })
    if (minMeta <= 0) return found
    return found.filter((match) => match.metaScore >= minMeta).slice(0, limit)
  }
  const uploads = searchPool(pools.uploads)
  if (uploadsOnly) return uploads
  const builtins = searchPool(pools.builtins)
  if (!uploads.length) return builtins
  if (!builtins.length) return uploads
  const searchKeys = (keys ?? queryKeysOf(query)).slice(0, 16)
  const uploadCoverage = matchedKeyCount(uploads[0].document, searchKeys)
  const builtinCoverage = matchedKeyCount(builtins[0].document, searchKeys)
  // An uploaded project document that covers at least as much of the question as the best built-in
  // form wins. A built-in form is used when it covers more of the question and scores clearly higher
  // (for example "confined space permit" with an unrelated Hot Work Permit uploaded).
  if (uploadCoverage >= builtinCoverage) return uploads
  return uploads[0].score >= builtins[0].score * UPLOAD_PREFERENCE ? uploads : builtins
}

/** Whether the best match names most of the requested words in its own title, description or file name. */
function coversQueryKeys(doc, keys) {
  if (!keys.length) return false
  const index = indexOf(doc)
  const meta = new Set([...index.titleKeys, ...index.descriptionKeys, ...index.fileNameKeys])
  const hits = keys.filter((key) => hasKeyOrNear(key, meta)).length
  const needed = keys.length <= 2 ? keys.length : Math.ceil(keys.length * 0.75)
  return hits >= needed
}

// ---------- Intent cues ----------

const DOC_WORD = /\b(?:documents?|files?|copy|copies)\b/i
const DOC_PHRASE = /\b(?:this|that|these|those|the|which|any|some|all|a|an|one|my|our)\s+(?:uploaded\s+|downloaded\s+|download\s+)?(?:documents?|files?|copies|copy)\b|\b(?:report|form|checklist|check\s+list|sheet|audit|score\s*card|assessment)\s+(?:documents?|files?)\b/i
const REQUEST_OBJECT = /\b(?:send|share|give|hand\s+over|forward|provide|email|whatsapp|download|open|view|show|list|display|find|locate|get|fetch|pull\s+up|need|want|require)\s+(?:me\s+|us\s+)?(?:(?:the|a|an|this|that|these|those|any|some|all|uploaded|downloaded|download)\s+)*(?:documents?|files?|copies|copy)\b/i
const REQUEST_COPY = /\b(?:send|share|give|hand\s+over|forward|provide|email|whatsapp|download|open|view|find|locate|get|fetch|pull\s+up|show|display|present)\b|\b(?:i|we)\s+(?:need|want|would\s+like|require)\b|\bwhere(?:'s| is| are)\b|\bdo (?:i|we) have\b|\bdo we have\b|\bis there\b|\b(?:can|could|may)\s+i\s+(?:get|have|see|open|download|view|read)\b/i
const REQUEST_ANY = /\b(?:send|share|give|hand\s+over|forward|provide|show|open|view|download|find|locate|get|fetch|pull\s+up|display|list)\b|\b(?:i|we)\s+(?:need|want|would\s+like|require)\b|\bwhere(?:'s| is| are)\b|\bdo (?:i|we) have\b|\bdo we have\b|\bis there\b/i
const CONTENT_CUE = /\b(?:what\s+does|what\s+do|what\s+did|what's\s+in|whats\s+in|what\s+is\s+in|what\s+are|what\s+is|what\s+was|what\s+were|what\s+about|according\s+to|based\s+on|how\s+many|how\s+much|say|says|said|mention|mentions|mentioned|state|states|listed|list|summar(?:y|ise|ize)|read|extract|tell\s+me|explain|total|totals|figures?|numbers?|details?|breakdown|contents?)\b/i
const ARTIFACT = /\b(?:monthly(?:\s+safety)?\s+reports?|safety\s+reports?|reports?|checklists?|check\s+lists?|permits?|forms?|templates?|sheets?|worksheets?|audits?|score\s*cards?|fitness|coshh|assessments?)\b/i
const GUIDANCE_START = /^(?:what|which|how\s+many)\s+(?:documents?|files?|copies|forms?|checklists?|permits?|reports?)\b[^.?!]{0,60}\b(?:need|needed|required?|require|must|should|for|before|to)\b/i
const GUIDANCE_DOC = /\b(?:what|which|how\s+many|do\s+(?:i|we)\s+need)\b[^.?!]{0,80}\b(?:documents?|files?|forms?|checklists?|permits?)\b[^.?!]{0,60}\b(?:need|needed|required?|require|for|before|to|must|should)\b|\b(?:need|needs|needed|required?)\s+(?:any\s+|a\s+|an\s+)?(?:documents?|files?|forms?|checklists?|permits?)\s+(?:for|before|to)\b/i
const LIST_CUE = /\b(?:uploaded|downloaded|available|stored|library|downloads?|sections?|any)\b/i
const UPLOAD_SCOPE = /\b(?:uploaded|uploads?|library|attachments?|attached)\b/i
const DOWNLOAD_WORD = /\b(?:download|downloads?|downloaded)\b/i
// Live-register questions ("Show open permits", "Show permit status", "Show the daily progress report")
// and generic workspace-report questions ("What does the monthly report say?") keep their own answers.
const LIVE_STATUS_NOUN = /\b(?:open|closed|active|overdue|pending|waiting|expired|expiring|approved|rejected|draft|completed|in\s+progress)\s+(?:(?:work|safety)\s+)?(?:permits?|observations?|ncrs?|incidents?|near[- ]?miss(?:es)?|records?|reports?|checklists?|inspections?|audits?|jsas?|items?|ones|actions?|findings|documents?)\b/i
const LIVE_NOUN_STATUS = /\b(?:permits?|reports?|records?|observations?|ncrs?|incidents?|checklists?|inspections?|audits?|jsas?|documents?|register|registers)\s+(?:status|statuses|register|registers|count|counts|total|totals|summary|overview|breakdown)\b/i
const LIVE_COUNT = /\b(?:how\s+many|how\s+much|number\s+of|count|total|totals|breakdown)\b[\s\S]{0,60}\b(?:permits?|reports?|records?|observations?|ncrs?|incidents?|checklists?|audits?|inspections?|jsas?)\b/i
const LIVE_DAILY_PROGRESS = /\b(?:daily\s+progress(?:\s+report)?|progress\s+report)\b/i
const LIVE_REPORT = /\b(?:(?:(?:monthly|month['’]?s?|daily|weekly|progress|safety|performance)\s+){1,3}report|(?:the|this|that|our|my)\s+report)\b/i
const HANDOVER_LEAD = /^\s*(?:please\s+|kindly\s+|can\s+you\s+|could\s+you\s+)?(?:show|display|present|send|share|give|hand\s+over|forward|provide|email|whatsapp|download|open|view|find|locate|get|fetch|pull\s+up|i\s+(?:need|want)|we\s+(?:need|want)|can\s+(?:i|we)\s+(?:get|have|see|open|view|download|read)|could\s+(?:i|we)\s+(?:get|have|see|open|view|download|read)|where(?:'s| is| are)|do\s+(?:i|we)\s+have|is\s+there)\b/i

const FILE_NAME_EXT = /\b[\w.-]+\.(?:pdf|docx?|xlsx?|xlsm|pptx?|csv|txt)\b/i
const FORMAT_WORD = /\b(?:pdf|docx?|xlsx?|xlsm|pptx?|spreadsheet|csv)\b/i

export function documentCue(text) {
  const raw = String(text ?? '').trim()
  const uploadScope = UPLOAD_SCOPE.test(raw)
  const downloadWord = DOWNLOAD_WORD.test(raw)
  const upload = uploadScope || downloadWord
  const fileNameExt = FILE_NAME_EXT.test(raw)
  const formatWord = FORMAT_WORD.test(raw)
  const ext = fileNameExt || formatWord
  const docWord = DOC_WORD.test(raw)
  const docPhrase = DOC_PHRASE.test(raw)
  const requestObject = REQUEST_OBJECT.test(raw)
  const requestCopy = REQUEST_COPY.test(raw)
  const requestAny = REQUEST_ANY.test(raw)
  const content = CONTENT_CUE.test(raw)
  const summaryLead = /^(?:summar(?:y|ise|ize)|overview|gist|brief|read|extract)\b/i.test(raw)
  const artifact = ARTIFACT.test(raw)
  const strong = upload || ext
  const listing = docWord && (requestAny || strong || LIST_CUE.test(raw))
  const docArtifact = docWord && requestAny && artifact
  const explicit = strong || docPhrase || requestObject || listing || docArtifact
  const hybrid = requestCopy && artifact
  const contentQuestion = content && (strong || docPhrase || requestObject || artifact || docArtifact || summaryLead)
  const guidanceQuestion = (GUIDANCE_START.test(raw) || GUIDANCE_DOC.test(raw)) && !strong && !ext && !docPhrase && !requestObject
  const liveRegister = LIVE_STATUS_NOUN.test(raw) || LIVE_NOUN_STATUS.test(raw) || LIVE_COUNT.test(raw) || LIVE_DAILY_PROGRESS.test(raw)
  const liveReport = LIVE_REPORT.test(raw)
  return {
    raw, strong, upload, uploadScope, downloadWord, fileNameExt, formatWord, ext, docWord, docPhrase, requestObject, requestCopy, requestAny, content,
    artifact, docArtifact, listing, explicit, hybrid, contentQuestion, guidanceQuestion, liveRegister, liveReport,
    directHandover: hybrid && HANDOVER_LEAD.test(raw),
  }
}

// ---------- Reply writing ----------

const P = (lang, en, tanglish, ta) => (lang === 'ta' ? ta : lang === 'tanglish' ? tanglish : en)
const assemble = (...parts) => parts.flat().filter((part) => typeof part === 'string' && part.trim()).join('\n\n')
const bullets = (lines) => lines.filter(Boolean).map((line) => `• ${line}`).join('\n')
const clip = (value, max = 300) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
const formatBytes = (bytes) => {
  const size = Number(bytes)
  if (!Number.isFinite(size) || size <= 0) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Number((size / 1024).toFixed(size < 10_240 ? 1 : 0))} KB`
  return `${Number((size / 1024 / 1024).toFixed(1))} MB`
}
const fileTypeLabel = (doc) => {
  const match = String(doc.fileName ?? '').toLowerCase().match(/\.([a-z0-9]+)$/)
  if (match) return match[1].toUpperCase()
  const mime = String(doc.mimeType ?? '').toLowerCase()
  if (mime.includes('pdf')) return 'PDF'
  if (mime.includes('spreadsheetml')) return 'XLSX'
  if (mime.includes('wordprocessingml')) return 'DOCX'
  if (mime.includes('presentationml')) return 'PPTX'
  if (mime.startsWith('text/')) return 'TEXT'
  if (mime.startsWith('image/')) return 'IMAGE'
  return 'FILE'
}
const safeTitle = (doc) => String(doc.title || doc.fileName || 'Uploaded document').replace(/["\n\r]+/g, ' ').trim().slice(0, 120)

export function downloadDocumentReference(doc) {
  const section = sectionFor(doc)
  const reference = {
    kind: 'document',
    title: doc.title || doc.fileName || (isBuiltinDocument(doc) ? 'Downloads document' : 'Uploaded document'),
    note: `${section.label} · ${doc.fileName || 'file'}`,
    fileName: doc.fileName || '',
    mimeType: doc.mimeType || '',
    sectionId: doc.sectionId || '',
  }
  if (isBuiltinDocument(doc)) {
    if (doc.url) reference.url = doc.url
  } else {
    reference.documentId = doc.id
  }
  return reference
}

function navAction(section) {
  return { label: `Open ${section.label}`, action: 'navigate', target: section.navKey }
}

function promptAction(label, prompt) {
  return { label, action: 'prompt', prompt }
}

function reply(content, meta = {}) {
  return { content: String(content).replace(/\n{3,}/g, '\n\n').trim(), meta }
}

function summarizeDoc(doc, maxChars = 700, maxLines = 10) {
  const index = indexOf(doc)
  const picked = []
  let size = 0
  for (const line of index.lines) {
    const clean = clip(line, 240)
    if (!clean) continue
    if (picked.length && size + clean.length + 1 > maxChars) break
    picked.push(clean)
    size += clean.length + 1
    if (picked.length >= maxLines) break
  }
  return picked
}

function displayTerms(text, keys) {
  const wanted = new Set(keys)
  const words = []
  for (const raw of String(text ?? '').split(/[^\p{L}\p{M}\p{N}.%-]+/u)) {
    const word = raw.replace(/[.?!,;:]+$/g, '')
    if (!word || word.length < 2) continue
    if (!contentKeys(word).some((key) => wanted.has(key))) continue
    if (words.some((existing) => existing.toLowerCase() === word.toLowerCase())) continue
    words.push(word)
    if (words.length >= 4) break
  }
  return words
}

const SUMMARY_CUE = /\b(?:summar(?:y|ise|ize)|overview|gist|brief|read|extract|tell\s+me\s+about|what(?:'s| is| are) (?:in|inside|on)|what does (?:it|the (?:document|file|report|checklist|form)) (?:contain|cover)|contents?)\b/i

function contentAnswer(ctx, doc, { keys = [], mode = 'content' } = {}) {
  const lang = ctx.lang
  const section = sectionFor(doc)
  const index = indexOf(doc)
  const readable = index.lines.length > 0
  const builtin = isBuiltinDocument(doc)
  const title = doc.title || doc.fileName || (builtin ? 'Downloads document' : 'Uploaded document')
  const fileName = doc.fileName || 'file'
  const context = { intent: 'document', documentIds: [doc.id], section: doc.sectionId ?? '', query: ctx.text, mode }
  const steps = [{
    kind: 'document',
    label: builtin
      ? (readable ? 'Read Downloads document' : 'Checked Downloads document')
      : (readable ? 'Read uploaded document' : 'Checked uploaded document'),
    detail: `${title} · ${fileName}`,
  }]
  const actions = [navAction(section)]
  const references = [downloadDocumentReference(doc)]
  const summaryPrompt = builtin
    ? `Summarise the Downloads document "${safeTitle(doc)}"`
    : `Summarise the uploaded document "${safeTitle(doc)}"`

  if (!readable) {
    const note = documentNote(doc)
    const reason = note ? `: ${note.replace(/[.\s]+$/, '')}` : ''
    const content = P(lang,
      `I found "${title}" (${fileName}) in ${section.label} on Downloads, but I could not read its text${reason}. You can still open or download the file below.`,
      `"${title}" (${fileName}) ${section.label} section-la kidaichadhu, aana adhoda text-a padikka mudiyala${reason}. Keela Open illa Download panni paakalaam.`,
      `"${title}" (${fileName}) ${section.label} பகுதியில் உள்ளது, ஆனால் அதன் உரையைப் படிக்க முடியவில்லை${reason}. கீழே Open அல்லது Download செய்து பார்க்கலாம்.`)
    return reply(content, { references, steps, suggestedActions: actions, context })
  }

  const detailKeys = keys.filter((key) => !index.metaKeys.has(key))
  let kind = 'summary'
  let lines = []
  if (detailKeys.length) {
    const found = matchLines(doc, keys, 6)
    if (found.length) { kind = 'content'; lines = found.map((match) => clip(match.text, 280)) }
    else if (SUMMARY_CUE.test(String(ctx.text ?? ''))) kind = 'summary'
    else kind = 'missing'
  }

  if (kind === 'content') {
    const header = builtin
      ? P(lang,
        `From the Downloads document "${title}" (${fileName}):`,
        `Downloads document "${title}" (${fileName})-la irundhu:`,
        `Downloads ஆவணம் "${title}" (${fileName}) இலிருந்து:`)
      : P(lang,
        `From the uploaded document "${title}" (${fileName}):`,
        `Uploaded document "${title}" (${fileName})-la irundhu:`,
        `பதிவேற்றப்பட்ட ஆவணம் "${title}" (${fileName}) இலிருந்து:`)
    const hint = P(lang,
      'Open the document below to check the full page.',
      'Full details-ukku keezha irukura document-a Open pannunga.',
      'முழு விவரங்களுக்கு கீழே உள்ள ஆவணத்தை Open செய்யவும்.')
    const content = assemble(header, bullets(lines), hint)
    actions.push(promptAction('Summarise this document', summaryPrompt))
    return reply(content, { references, steps, suggestedActions: actions.slice(0, 4), context: { ...context, mode: kind } })
  }

  if (kind === 'missing') {
    const terms = displayTerms(ctx.text, detailKeys)
    const termText = terms.length ? terms.join(', ') : 'that detail'
    const content = builtin
      ? P(lang,
        `I read the Downloads document "${title}" (${fileName}), but I could not find a mention of ${termText} in its text. Open it below to check the full page.`,
        `Downloads document "${title}" (${fileName})-a padichen, aana adhula ${termText} pathi edhuvum kaanala. Keela Open panni paakunga.`,
        `Downloads ஆவணம் "${title}" (${fileName})-ஐப் படித்தேன்; அதில் ${termText} பற்றிய குறிப்பு கிடைக்கவில்லை. கீழே Open செய்து பார்க்கவும்.`)
      : P(lang,
        `I read the uploaded document "${title}" (${fileName}), but I could not find a mention of ${termText} in its text. Open it below to check the full page.`,
        `Uploaded document "${title}" (${fileName})-a padichen, aana adhula ${termText} pathi edhuvum kaanala. Keela Open panni paakunga.`,
        `பதிவேற்றப்பட்ட ஆவணம் "${title}" (${fileName})-ஐப் படித்தேன்; அதில் ${termText} பற்றிய குறிப்பு கிடைக்கவில்லை. கீழே Open செய்து பார்க்கவும்.`)
    actions.push(promptAction('Summarise this document', summaryPrompt))
    return reply(content, { references, steps, suggestedActions: actions.slice(0, 4), context: { ...context, mode: kind } })
  }

  lines = summarizeDoc(doc)
  if (!lines.length) {
    return contentAnswer(ctx, doc, { keys: [], mode: 'summary' })
  }
  const header = builtin
    ? P(lang,
      `Here is what the Downloads document "${title}" (${fileName}) contains:`,
      `Downloads document "${title}" (${fileName})-la irukkuradhu:`,
      `Downloads ஆவணம் "${title}" (${fileName}) இல் உள்ளவை:`)
    : P(lang,
      `Here is what the uploaded document "${title}" (${fileName}) contains:`,
      `Uploaded document "${title}" (${fileName})-la irukkuradhu:`,
      `பதிவேற்றப்பட்ட ஆவணம் "${title}" (${fileName}) இல் உள்ளவை:`)
  const hint = P(lang,
    'Open the document below to see the full file.',
    'Full file-a paakka keezha irukura document-a Open pannunga.',
    'முழுக் கோப்பைப் பார்க்க கீழே உள்ள ஆவணத்தை Open செய்யவும்.')
  const content = assemble(header, bullets(lines), hint)
  return reply(content, { references, steps, suggestedActions: actions.slice(0, 4), context: { ...context, mode: 'summary' } })
}

function handoverAnswer(ctx, docs, { mode = 'handover' } = {}) {
  if (!docs.length) return null
  const lang = ctx.lang
  const multiple = docs.length > 1
  const builtin = docs.every(isBuiltinDocument)
  const sections = [...new Set(docs.map((doc) => sectionFor(doc).label))]
  const sectionText = sections.length === 1 ? sections[0] : 'Downloads'
  const heading = builtin
    ? P(lang,
      multiple
        ? `I found ${docs.length} Downloads documents${sections.length === 1 ? ` in ${sections[0]}` : ''}:`
        : `I found this Downloads document in ${sections[0]}:`,
      multiple ? `${sectionText}-la ${docs.length} Downloads documents irukku:` : `${sectionText} section-la indha Downloads document kidaichadhu:`,
      multiple ? `${sectionText} பகுதியில் ${docs.length} Downloads ஆவணங்கள் உள்ளன:` : `${sectionText} பகுதியில் இந்த Downloads ஆவணம் கிடைத்தது:`)
    : P(lang,
      multiple
        ? `I found ${docs.length} uploaded documents${sections.length === 1 ? ` in ${sections[0]}` : ''}:`
        : `I found this uploaded document in ${sections[0]}:`,
      multiple ? `${sectionText}-la ${docs.length} uploaded documents kidaichadhu:` : `${sectionText} section-la upload pannirukura indha document kidaichadhu:`,
      multiple ? `${sectionText} பகுதியில் ${docs.length} பதிவேற்றப்பட்ட ஆவணங்கள் கிடைத்தன:` : `${sectionText} பகுதியில் பதிவேற்றப்பட்ட இந்த ஆவணம் கிடைத்தது:`)
  const lines = docs.map((doc) => {
    const section = sectionFor(doc)
    const meta = [section.label, fileTypeLabel(doc), formatBytes(doc.sizeBytes)].filter(Boolean).join(' · ')
    const description = clip(doc.description, 160)
    return `• ${doc.title} — ${doc.fileName} (${meta})${description ? `\n  ${description}` : ''}`
  }).join('\n')
  const hint = P(lang,
    multiple ? 'Use the Open or Download button under a document to open it or save a copy.' : 'Use Open to preview it, or Download to save a copy.',
    multiple ? 'Endha document venum-na adhoda Open illa Download button-a press pannunga.' : 'Open panni paakalaam, illa Download panni save pannalaam.',
    multiple ? 'தேவையான ஆவணத்தின் Open அல்லது Download பொத்தானை அழுத்தவும்.' : 'Open மூலம் பார்க்கலாம், அல்லது Download மூலம் சேமிக்கலாம்.')
  const ask = mode === 'list' && multiple
    ? P(lang,
      'Tell me the topic, section or part of the file name if you need a particular one.',
      'Edhavadhu specific document venum-na topic, section illa file name-la konjam sollunga.',
      'குறிப்பிட்ட ஆவணம் வேண்டுமெனில் தலைப்பு, பகுதி அல்லது கோப்புப் பெயரின் ஒரு பகுதியைச் சொல்லவும்.')
    : ''
  const content = assemble(heading, lines, hint, ask)
  const first = docs[0]
  const actions = sections.length === 1 ? [navAction(sectionFor(first))] : [{ label: 'Open Downloads', action: 'navigate', target: 'downloads' }]
  if (!multiple && indexOf(first).lines.length > 0) {
    actions.push(promptAction('Summarise this document', builtin
      ? `Summarise the Downloads document "${safeTitle(first)}"`
      : `Summarise the uploaded document "${safeTitle(first)}"`))
  }
  return reply(content, {
    references: docs.slice(0, 6).map(downloadDocumentReference),
    steps: [{ kind: 'document', label: builtin ? 'Searched Downloads documents' : 'Searched uploaded documents', detail: `${docs.length} matching document${docs.length === 1 ? '' : 's'}` }],
    suggestedActions: actions.slice(0, 4),
    context: {
      intent: 'document', documentIds: docs.map((doc) => doc.id).slice(0, 12), section: sections.length === 1 ? first.sectionId : '', query: ctx.text, mode,
      ...(docs.length > 1 ? { listedDocumentIds: docs.map((doc) => doc.id).slice(0, 12) } : {}),
    },
  })
}

function notFoundAnswer(ctx, allDocs, cue, sectionHint) {
  const lang = ctx.lang
  const sectionId = sectionHint || null
  const section = sectionId ? sectionFor({ sectionId }) : null
  const target = section?.navKey ?? 'downloads'
  const where = section ? ` in ${section.label}` : ''
  let content
  if (allDocs.length) {
    const list = allDocs.slice(0, 6).map((doc) => `${doc.title} (${sectionFor(doc).label})`).join('; ')
    content = P(lang,
      `I could not find an uploaded document matching that request${where} for this project. Uploaded documents in this project: ${list}. Ask me by topic or section, or open Downloads to see them all.`,
      `Andha request-ku match aana uploaded document indha project-la${where} kaanala. Indha project-la irukura uploaded documents: ${list}. Topic illa section solli kelunga, illa Downloads-la paakalaam.`,
      `இந்தத் திட்டத்தில் அந்தக் கோரிக்கைக்குப் பொருந்தும் பதிவேற்றப்பட்ட ஆவணம்${where} கிடைக்கவில்லை. இந்தத் திட்டத்தில் உள்ள ஆவணங்கள்: ${list}. தலைப்பு அல்லது பகுதியைச் சொல்லிக் கேட்கவும், அல்லது Downloads-இல் பார்க்கவும்.`)
  } else {
    content = P(lang,
      section
        ? `No documents have been uploaded to this project's Downloads library yet. Upload the file in Downloads → ${section.label}, then ask me again.`
        : 'No documents have been uploaded to this project\'s Downloads library yet. Upload the file in Downloads, then ask me again.',
      section
        ? `Indha project-oda Downloads library-la innum document upload pannala. Downloads → ${section.label}-la upload panni, aprom enna kelunga.`
        : 'Indha project-oda Downloads library-la innum document upload pannala. Downloads-la upload panni, aprom enna kelunga.',
      section
        ? `இந்தத் திட்டத்தின் Downloads நூலகத்தில் இன்னும் ஆவணம் பதிவேற்றப்படவில்லை. Downloads → ${section.label} பகுதியில் பதிவேற்றி, பிறகு மீண்டும் கேட்கவும்.`
        : 'இந்தத் திட்டத்தின் Downloads நூலகத்தில் இன்னும் ஆவணம் பதிவேற்றப்படவில்லை. Downloads பகுதியில் பதிவேற்றி, பிறகு மீண்டும் கேட்கவும்.')
  }
  void cue
  return reply(content, {
    references: [],
    steps: [{ kind: 'document', label: 'Searched uploaded documents', detail: allDocs.length ? `${allDocs.length} document${allDocs.length === 1 ? '' : 's'} in this project` : 'No uploaded documents in this project' }],
    suggestedActions: [{ label: section ? `Open ${section.label}` : 'Open Downloads', action: 'navigate', target }],
    context: { intent: 'document', documentIds: [], section: sectionId ?? '', query: ctx.text, mode: 'not-found' },
  })
}

// ---------- Question and follow-up planning ----------

function topDocuments(matches, limit = 4) {
  if (!matches.length) return []
  const topScore = matches[0].score
  return matches
    .filter((match, index) => index === 0 || (match.score >= topScore * 0.5 && match.score >= 1))
    .slice(0, limit)
    .map((match) => match.document)
}

export function planDocumentQuestion(ctx, { guidance = false } = {}) {
  const cue = documentCue(ctx.text)
  const pools = splitDocumentPools(ctx.documents)
  const pageSection = pageSectionFor(ctx.page)
  const inferred = inferSectionFromText(ctx.text)
  const sectionHint = pageSection ?? inferred
  const keys = queryKeysOf(ctx.text)

  if (cue.guidanceQuestion) return null
  // Safety guidance ("what is the checklist for hot work?", "how do I get a permit?") keeps its own
  // answer unless the message clearly asks for an uploaded file or directly shows a matching document.
  if (guidance && !cue.explicit && !cue.directHandover) return null
  if (!cue.explicit && !cue.hybrid && !cue.contentQuestion) return null

  // Live register questions keep their answers unless an uploaded file or document type was named.
  // A concrete file name (with its extension) is upload-scoped; a bare format word such as "PDF"
  // can still match a built-in Downloads form.
  const uploadRequest = cue.uploadScope || cue.fileNameExt
  if (cue.liveRegister && !uploadRequest) return null
  let liveReportUploads = false
  if (cue.liveReport && !uploadRequest) {
    // "What does the monthly report say?" keeps the live/report answer. A direct handover such as
    // "I need the monthly safety report" may still hand over a matching project upload, never a built-in.
    if (!cue.directHandover) return null
    liveReportUploads = true
  }

  const hasUploads = pools.uploads.length > 0
  const hasBuiltins = pools.builtins.length > 0
  if (!hasUploads && !hasBuiltins) {
    if (cue.explicit) return notFoundAnswer(ctx, [], cue, sectionHint)
    return null
  }

  // Listings and requests that name no topic only show this project's uploads. The built-in catalogue
  // is never presented as if those files were uploaded to the project.
  if (!keys.length) {
    if (!hasUploads) {
      if (cue.explicit) return notFoundAnswer(ctx, [], cue, sectionHint)
      return null
    }
    let candidates = pageSection ? pools.uploads.filter((doc) => doc.sectionId === pageSection) : pools.uploads
    if (!candidates.length) candidates = pools.uploads
    if (cue.contentQuestion && candidates.length === 1) return contentAnswer(ctx, candidates[0], { keys: [], mode: 'summary' })
    return handoverAnswer(ctx, candidates.slice(0, 6), { mode: candidates.length > 1 ? 'list' : 'handover' })
  }

  const uploadsOnly = uploadRequest || liveReportUploads || (cue.listing && !/\b(?:about|regarding|covering|mentioning|related\s+to|for|on)\b/i.test(ctx.text))
  if (liveReportUploads && !hasUploads) return null
  const matches = searchDocumentPools(pools, ctx.text, {
    keys,
    limit: 6,
    uploadsOnly,
    minMeta: cue.explicit ? 0 : 1,
  })
  if (!matches.length) {
    if (cue.explicit) return notFoundAnswer(ctx, pools.uploads, cue, sectionHint)
    return null
  }
  // "Show the hot work checklist" only hands over a file that matches the topic itself; otherwise the
  // company checklist guidance keeps the answer.
  if (guidance && !cue.explicit && (!cue.directHandover || !coversQueryKeys(matches[0].document, keys))) return null
  if (cue.contentQuestion) {
    return contentAnswer(ctx, matches[0].document, { keys, mode: keys.length ? 'content' : 'summary' })
  }

  return handoverAnswer(ctx, topDocuments(matches, 4), { mode: 'handover' })
}

const ORDINAL_PATTERNS = [
  [/\b(?:first|1st)\s+(?:one|document|file|report|checklist|form|permit|pdf|copy|link)\b|^(?:the\s+)?(?:first|1st)(?:\s+one)?[.!?]*$/i, 0],
  [/\b(?:second|2nd)\s+(?:one|document|file|report|checklist|form|permit|pdf|copy|link)\b|^(?:the\s+)?(?:second|2nd)(?:\s+one)?[.!?]*$/i, 1],
  [/\b(?:third|3rd)\s+(?:one|document|file|report|checklist|form|permit|pdf|copy|link)\b|^(?:the\s+)?(?:third|3rd)(?:\s+one)?[.!?]*$/i, 2],
  [/\b(?:fourth|4th)\s+(?:one|document|file|report|checklist|form|permit|pdf|copy|link)\b|^(?:the\s+)?(?:fourth|4th)(?:\s+one)?[.!?]*$/i, 3],
  [/\b(?:fifth|5th)\s+(?:one|document|file|report|checklist|form|permit|pdf|copy|link)\b|^(?:the\s+)?(?:fifth|5th)(?:\s+one)?[.!?]*$/i, 4],
  [/\b(?:sixth|6th)\s+(?:one|document|file|report|checklist|form|permit|pdf|copy|link)\b|^(?:the\s+)?(?:sixth|6th)(?:\s+one)?[.!?]*$/i, 5],
  [/\b(?:last|final)\s+(?:one|document|file|report|checklist|form|permit|pdf|copy|link)\b|^(?:the\s+)?(?:last|final)(?:\s+one)?[.!?]*$/i, -1],
]

function pickOrdinal(text) {
  for (const [pattern, index] of ORDINAL_PATTERNS) if (pattern.test(text)) return index
  return null
}

export function documentFollowUp(ctx, previous, { guidance = false } = {}) {
  const allDocs = (Array.isArray(ctx.documents) ? ctx.documents : []).filter((doc) => doc && doc.id)
  if (!allDocs.length || !previous) return null
  const pools = splitDocumentPools(allDocs)
  const ids = Array.isArray(previous.documentIds) ? previous.documentIds : []
  const known = ids.map((id) => allDocs.find((doc) => doc.id === id)).filter(Boolean)
  if (!known.length && previous.intent !== 'document') return null
  const text = String(ctx.text ?? '').trim()
  const wordCount = text.split(/\s+/).filter(Boolean).length
  if (!text || wordCount > 18) return null
  // A record reference is answered by the record rules, never read as text inside a document.
  if (/\b[A-Z]{2,6}-\d{2,5}(?:-\d+)?\b/.test(text)) return null
  const cue = documentCue(text)
  if (cue.guidanceQuestion) return null
  if (guidance && !cue.explicit) return null

  // Same scoping and live-answer guards as a fresh document question. Explicit "uploaded"/"library"
  // wording and concrete file names stay inside this project's uploads; a bare format word does not.
  const uploadScoped = cue.uploadScope || cue.fileNameExt
  const uploadRequest = uploadScoped
  if (cue.liveRegister && !uploadRequest) return null
  let liveReportUploads = false
  if (cue.liveReport && !uploadRequest) {
    if (!cue.directHandover) return null
    liveReportUploads = true
  }
  if (uploadScoped && !pools.uploads.length && cue.explicit) {
    return notFoundAnswer(ctx, [], cue, inferSectionFromText(text))
  }
  if (liveReportUploads && !pools.uploads.length) return null

  const keys = queryKeysOf(text)
  const listed = (Array.isArray(previous.listedDocumentIds) ? previous.listedDocumentIds : [])
    .map((id) => allDocs.find((doc) => doc.id === id)).filter(Boolean)
  const knownScoped = uploadScoped ? known.filter((doc) => !isBuiltinDocument(doc)) : known
  const listedScoped = uploadScoped ? listed.filter((doc) => !isBuiltinDocument(doc)) : listed
  const candidates = knownScoped.length ? knownScoped : (uploadScoped ? pools.uploads : allDocs)
  const listPool = listedScoped.length > 1 ? listedScoped : knownScoped
  const topicCue = /\b(?:about|regarding|covering|mentioning|related\s+to|for|on)\b/i.test(text)
  const listingScoped = uploadScoped || liveReportUploads || (cue.listing && !topicCue)
  const keepList = (answer, pool) => {
    if (!answer || !Array.isArray(pool) || pool.length < 2) return answer
    return { ...answer, meta: { ...answer.meta, context: { ...(answer.meta?.context ?? {}), listedDocumentIds: pool.map((doc) => doc.id) } } }
  }

  const ordinal = pickOrdinal(text)
  if (ordinal !== null && listPool.length > 1) {
    const selected = ordinal < 0 ? listPool.at(-1) : listPool[Math.min(ordinal, listPool.length - 1)]
    if (selected) {
      const answer = cue.contentQuestion || cue.content
        ? contentAnswer(ctx, selected, { keys, mode: keys.length ? 'content' : 'summary' })
        : handoverAnswer(ctx, [selected], { mode: 'handover' })
      return keepList(answer, listPool)
    }
  }

  // "Show me the uploaded documents" / "List the uploaded checklists": a fresh listing, not about the last answer.
  const pluralListing = cue.explicit
    && /\b(?:documents|files|copies|reports|checklists|permits|forms|sheets|audits|all)\b/i.test(text)
    && !/\b(?:this|that|these|those)\s+(?:document|file|copy|report|checklist|permit|form)\b/i.test(text)
  if (pluralListing) return planDocumentQuestion(ctx, { guidance })

  const refersToPrevious = /\b(?:it|this|that|these|those|them|same|above|previous|the document|the file|that file|this file|that document|this document|that report|this report|the report|the checklist|the form|the pdf|the copy|the sheet|the audit)\b/i.test(text)
  const followLead = /^(?:and|also|then|what\s+else|anything\s+else|more|next|same)\b/i.test(text)

  // Asking what the previous document says, or following up on a detail inside a document's text.
  if (cue.contentQuestion || (cue.content && (refersToPrevious || followLead || (keys.length && previous.intent === 'document')))) {
    if (!keys.length) {
      const target = candidates[0]
      if (!target) return null
      return keepList(contentAnswer(ctx, target, { keys: [], mode: 'summary' }), listPool)
    }
    let best = null
    for (const doc of candidates) {
      const found = matchLines(doc, keys, 6)
      if (found.length && (!best || found.length > best.count)) best = { doc, count: found.length }
    }
    const canSearchFresh = cue.explicit || (!refersToPrevious && followLead) || (cue.contentQuestion && uploadScoped)
    if (!best && canSearchFresh) {
      const ranked = searchDocumentPools(pools, text, {
        keys, limit: 3, uploadsOnly: uploadScoped, minMeta: cue.explicit || uploadScoped ? 0 : 1,
      })
      if (ranked.length) best = { doc: ranked[0].document, count: 1 }
    }
    if (best) return keepList(contentAnswer(ctx, best.doc, { keys, mode: 'content' }), listPool)
    if (refersToPrevious && candidates.length) {
      return keepList(contentAnswer(ctx, candidates[0], { keys, mode: 'content' }), listPool)
    }
    if (cue.explicit) return keepList(notFoundAnswer(ctx, pools.uploads, cue, inferSectionFromText(text)), listPool)
    if (cue.contentQuestion && candidates.length) {
      return keepList(contentAnswer(ctx, candidates[0], { keys, mode: 'content' }), listPool)
    }
    return null
  }

  const handoverFollow = /\b(?:send|share|download|open|view|give|hand\s+over|forward|link|where|show|get|need|want|pdf|copy|file|document|documents|attach)\b/i.test(text)
  const explicitHere = cue.explicit || cue.hybrid
  if (handoverFollow && (refersToPrevious || followLead || explicitHere)) {
    if (keys.length && explicitHere) {
      // A request naming a topic or section picks the matching document without needing its exact file name.
      const matches = searchDocumentPools(pools, text, { keys, limit: 6, uploadsOnly: listingScoped })
      if (matches.length) return keepList(handoverAnswer(ctx, topDocuments(matches, 4), { mode: 'handover' }), listPool)
      if (cue.explicit) return keepList(notFoundAnswer(ctx, pools.uploads, cue, inferSectionFromText(text)), listPool)
      if ((refersToPrevious || followLead) && candidates.length) {
        return keepList(handoverAnswer(ctx, candidates.slice(0, 4), { mode: candidates.length > 1 ? 'list' : 'handover' }), listPool)
      }
      return null
    }
    if (explicitHere && !refersToPrevious && !followLead) {
      const pool = (listingScoped ? pools.uploads : allDocs).slice(0, 6)
      if (pool.length) return keepList(handoverAnswer(ctx, pool, { mode: keys.length ? 'handover' : 'list' }), listPool)
      if (cue.hybrid) return null
      return keepList(notFoundAnswer(ctx, pools.uploads, cue, inferSectionFromText(text)), listPool)
    }
    if (!candidates.length) return null
    return keepList(handoverAnswer(ctx, candidates.slice(0, 4), { mode: candidates.length > 1 ? 'list' : 'handover' }), listPool)
  }
  return null
}

// ---------- Tools for the optional language model ----------

function resolveDocument(documents, reference) {
  const ref = String(reference ?? '').trim()
  if (!ref) return null
  const exact = documents.find((doc) => doc.id === ref)
  if (exact) return exact
  const lower = ref.toLowerCase()
  const named = documents.find((doc) => String(doc.title ?? '').toLowerCase() === lower || String(doc.fileName ?? '').toLowerCase() === lower)
    ?? documents.find((doc) => String(doc.title ?? '').toLowerCase().includes(lower) || String(doc.fileName ?? '').toLowerCase().includes(lower))
  if (named) return named
  return searchDocumentPools(splitDocumentPools(documents), ref, { limit: 1 })[0]?.document ?? null
}

/** Formatted result for the model's search_download_documents tool. */
export function searchDownloadDocuments(documents, args = {}) {
  const all = (Array.isArray(documents) ? documents : []).filter((doc) => doc && doc.id)
  const sectionId = args.section ? resolveSectionId(args.section) : null
  const pools = splitDocumentPools(all)
  const inSection = (doc) => !sectionId || doc.sectionId === sectionId
  const uploads = pools.uploads.filter(inSection)
  const builtins = pools.builtins.filter(inSection)
  const limit = Math.max(1, Math.min(8, Number(args.limit) || 5))
  const query = String(args.query ?? '').trim()
  // Uploaded project documents win when competitive; built-in Downloads forms are the fallback.
  const matches = searchDocumentPools({ uploads, builtins }, query, { limit })
  return {
    total: uploads.length + builtins.length,
    ...(sectionId ? { section: downloadSectionLabel(sectionId) } : {}),
    ...(builtins.length ? { uploadedTotal: uploads.length, builtinTotal: builtins.length } : {}),
    documents: matches.map(({ document, matchedLines }) => {
      const index = indexOf(document)
      const note = documentNote(document)
      return {
        id: document.id, title: document.title, section: downloadSectionLabel(document.sectionId), sectionId: document.sectionId,
        fileName: document.fileName, mimeType: document.mimeType, sizeBytes: document.sizeBytes,
        description: document.description || undefined,
        ...(document.builtin ? { builtin: true, url: document.url } : {}),
        readable: index.lines.length > 0,
        ...(note ? { note } : {}),
        ...(matchedLines.length ? { matchingLines: matchedLines.map((line) => clip(line, 400)) } : {}),
      }
    }),
  }
}

/** Formatted result for the model's read_download_document tool. */
export function readDownloadDocument(documents, args = {}) {
  const all = (Array.isArray(documents) ? documents : []).filter((doc) => doc && doc.id)
  const doc = resolveDocument(all, args.document ?? args.id ?? args.title ?? '')
  if (!doc) return { error: 'No uploaded document matches that id, title or file name in this project, and no built-in Downloads form matches either.' }
  const index = indexOf(doc)
  const readable = index.lines.length > 0
  const note = documentNote(doc)
  const keys = queryKeysOf(String(args.query ?? ''))
  const matches = keys.length ? matchLines(doc, keys, 8).map((match) => clip(match.text, 400)) : []
  const full = String(doc.text ?? '').trim()
  const max = Math.max(1000, Math.min(20_000, Number(args.limit) || 12_000))
  const start = Math.max(0, Math.min(Number(args.offset) || 0, full.length))
  const slice = full.slice(start, start + max)
  return {
    id: doc.id, title: doc.title, section: downloadSectionLabel(doc.sectionId), sectionId: doc.sectionId,
    fileName: doc.fileName, mimeType: doc.mimeType, description: doc.description || undefined,
    ...(doc.builtin ? { builtin: true, url: doc.url } : {}),
    readable, ...(note ? { note } : {}),
    ...(matches.length ? { matchingLines: matches } : {}),
    ...(readable ? { text: slice, ...(start + slice.length < full.length ? { truncated: true, nextOffset: start + slice.length } : {}) } : {}),
  }
}

/** Resolve one doc by id for model citations. */
export function downloadDocumentById(documents, id) {
  return (Array.isArray(documents) ? documents : []).find((doc) => doc && doc.id === id) ?? null
}
