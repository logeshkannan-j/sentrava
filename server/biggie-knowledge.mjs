// Biggie's knowledge: the safety topics in shared/safety-knowledge.json, the register procedures and workflows
// (shared/procedures.json and shared/workflows.json) and the company permit checklists (server/permit-catalog.mjs).
// Everything is read and indexed once, when the server starts, so a search takes a few milliseconds.
// Search understands English, Tamil script and Tanglish (Tamil typed in English letters), plurals and small misspellings.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { roleDefinition } from './identity.mjs'
import { PERMIT_TYPES } from './permit-catalog.mjs'
import { PERMIT_ACTION_LABELS, PERMIT_EVIDENCE_LABELS, PERMIT_TRANSITIONS, SIGNATURE_SLOTS } from './permit-workflow.mjs'
import { registers } from './registers.mjs'
import { catalogTypes, catalogWorkflow, confirmationLabel, fieldDefinition, procedureFor, procedurePurpose, resolveState } from './workflow-catalog.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = JSON.parse(readFileSync(resolve(root, 'shared/safety-knowledge.json'), 'utf8'))

export const SOURCE_COMPANY = 'Company permit checklist'
export const SOURCE_SENTRAVA = 'SANTRA procedure'
export const SOURCE_GENERAL = 'General good practice'

// ---------- Text ----------

const TAMIL = /[\u0B80-\u0BFF]/
const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉'

export const hasTamil = (text) => TAMIL.test(String(text ?? ''))

export function normaliseText(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[₀-₉]/g, (char) => String(SUBSCRIPT_DIGITS.indexOf(char)))
    .replace(/[’‘`´]/g, "'")
}

export function wordsOf(text) {
  return normaliseText(text).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
}

// Words that carry no topic in a question, in English, Tanglish and Tamil.
const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from', 'with', 'into', 'onto', 'about', 'as', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'am', 'do', 'does', 'did', 'done', 'doing', 'have', 'has', 'had', 'i', 'me', 'my', 'we', 'us', 'our', 'you',
  'your', 'it', 'its', 'this', 'that', 'these', 'those', 'there', 'here', 'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how',
  'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must', 'need', 'needs', 'want', 'please', 'pls', 'tell', 'explain', 'know',
  'give', 'show', 'any', 'some', 'all', 'every', 'each', 'so', 'than', 'then', 'too', 'very', 'just', 'also', 'not', 'no', 'yes', 'ok', 'okay',
  'thing', 'things', 'way', 'ways', 'kind', 'sort', 'get', 'got', 'make', 'use', 'used', 'using', 'one', 'someone', 'anyone', 'everyone', 'before',
  'after', 'during', 'while', 'again', 'like', 'up', 'out', 'off', 'over', 'under', 'again', 'sir', 'madam', 'bro', 'anna', 'akka', 'thambi',
  // Tanglish fillers
  'enna', 'ennanu', 'epdi', 'eppadi', 'eppudi', 'yepdi', 'panna', 'pannanum', 'pannunga', 'pannu', 'pannalam', 'pannalaama', 'pannuvom', 'venum',
  'vendum', 'venuma', 'iruku', 'irukku', 'irukka', 'irukkanum', 'irukanum', 'sollu', 'sollunga', 'solunga', 'theriyuma', 'theriyum', 'enaku',
  'enakku', 'naan', 'naama', 'namma', 'nanga', 'oru', 'la', 'le', 'ku', 'ah', 'aa', 'da', 'pa', 'nu', 'than', 'thaan', 'ellam', 'edhu', 'ethu',
  'edhuku', 'ethuku', 'yen', 'yaar', 'yaaru', 'eppo', 'epo', 'mudiyuma', 'mudiyum', 'seri', 'sari', 'konjam', 'appuram', 'aprom', 'apram', 'inga',
  'anga', 'indha', 'intha', 'andha', 'antha', 'vandhu', 'podanum', 'pannum', 'kudunga', 'kodunga', 'paathu', 'pathi', 'pathhi', 'mela', 'keela',
  // Tamil fillers
  'என்ன', 'எப்படி', 'செய்ய', 'செய்வது', 'வேண்டும்', 'வேணும்', 'எது', 'ஏன்', 'யார்', 'எப்போது', 'ஒரு', 'இந்த', 'அந்த', 'நான்', 'நாம்', 'நமது', 'எனக்கு',
  'சொல்லுங்கள்', 'சொல்லு', 'பற்றி', 'உள்ள', 'இருக்கு', 'இருக்கிறது', 'முன்', 'பின்', 'மற்றும்', 'அல்லது', 'தான்', 'கொடு', 'காட்டு',
])

/** A light English stemmer: plurals, -ing, -ed and a few endings, so "welding", "welder" and "welds" meet. */
function stem(word) {
  if (word.length <= 3 || /\d/.test(word)) return word
  let out = word
  if (out.endsWith('ies') && out.length > 4) out = `${out.slice(0, -3)}y`
  else if (out.endsWith('sses')) out = out.slice(0, -2)
  else if (/(ches|shes|xes|zes)$/.test(out)) out = out.slice(0, -2)
  else if (out.endsWith('s') && !/(ss|us|is)$/.test(out)) out = out.slice(0, -1)
  if (out.endsWith('ing') && out.length > 5) out = out.slice(0, -3)
  else if (out.endsWith('ed') && out.length > 4) out = out.slice(0, -2)
  if (out.endsWith('ation') && out.length > 7) out = out.slice(0, -3)
  else if (out.endsWith('tion') && out.length > 6) out = out.slice(0, -3)
  else if (out.endsWith('er') && out.length > 5) out = out.slice(0, -2)
  if (out.endsWith('e') && out.length > 4) out = out.slice(0, -1)
  if (/([^aeioulsz])\1$/.test(out)) out = out.slice(0, -1)
  return out
}

/** Spelling-free key for Tanglish: "thotti", "totti" and "thoti" become one key. */
function phonetic(word) {
  return word
    .replace(/zh/g, 'l')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/sh/g, 's')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/(.)\1+/g, '$1')
    .replace(/y$/, 'i')
}

export function termKey(word) {
  return TAMIL.test(word) ? word : phonetic(stem(word))
}

// "near" is kept only in "near miss" and "near hit"; elsewhere it is a place word ("near Gate 2").
function contentWords(text) {
  const words = wordsOf(text)
  return words.filter((word, index) => {
    if (word === 'near') return /^(miss|misses|missed|hit|hits)$/.test(words[index + 1] ?? '')
    return !STOPWORDS.has(word) && (word.length > 1 || /\d/.test(word))
  })
}
export const contentKeys = (text) => contentWords(text).map(termKey)

/** Edit distance with transpositions, stopping early once it passes `max`. */
export function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const rows = [Array.from({ length: b.length + 1 }, (_, index) => index)]
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i]
    let best = i
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(rows[i - 1][j] + 1, row[j - 1] + 1, rows[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, rows[i - 2][j - 2] + 1)
      row.push(value)
      if (value < best) best = value
    }
    if (best > max) return max + 1
    rows.push(row)
  }
  return rows[a.length][b.length]
}

// ---------- Roles ----------

export function roleLabel(role) {
  return roleDefinition(role)?.label ?? String(role ?? '')
}

export function joinList(items, word = 'and') {
  const list = items.filter(Boolean)
  if (list.length <= 1) return list[0] ?? ''
  return `${list.slice(0, -1).join(', ')} ${word} ${list.at(-1)}`
}

// ---------- Topics ----------

const topics = source.topics
const topicMap = new Map(topics.map((topic) => [topic.id, topic]))
export const knowledgeSources = source.sources

export const knowledgeTopicCount = () => topics.length
export const topicById = (id) => topicMap.get(id) ?? null
export const allTopics = () => topics

/** Compact list of every topic title, for grounding a model in what the safety knowledge base covers. */
export function knowledgeOutline() {
  return topics.map((topic) => topic.title).join(' · ')
}

// ---------- Permit checklists ----------

const PERMIT_MAP = new Map(PERMIT_TYPES.map((definition) => [definition.type, definition]))

export function checklistFor(permitType) {
  const definition = PERMIT_MAP.get(permitType)
  if (!definition) return null
  return {
    type: definition.type,
    title: definition.title,
    form: definition.sourceForm ? `${definition.title} (form ${definition.sourceForm})` : definition.title,
    sourceForm: definition.sourceForm ?? '',
    hazards: [...(definition.hazards ?? [])],
    ppe: [...(definition.ppe ?? [])],
    items: definition.checklist.map((item) => ({ section: item.section ?? '', text: item.text, mandatory: Boolean(item.mandatory) })),
  }
}

export const permitTypeNames = () => PERMIT_TYPES.map((definition) => definition.type)

// Words that name each company permit, used when a question names the work rather than the permit.
const PERMIT_WORDS = [
  ['Hot work', /\bhot ?work|weld|gas cut|cutting torch|grind|braz|solder|வெல்டிங்|கிரைண்டிங்|சூடான வேலை|ஹாட் ?வொர்க்/i],
  ['Confined space', /confined|man ?hole|\bsump|septic|\btanks?\b|sewer|\bvessel|மேன்ஹோல்|தொட்டி|சம்ப்|மூடிய இடம்|thotti/i],
  ['Work at height', /height|\broof|scaffold|ladder|edge protection|\bmewp\b|boom lift|scissor lift|உயர|சாரம்|saaram|uyara/i],
  ['Electrical', /electric|\bpanel|isolat|\bloto\b|lock ?out|live (wire|cable|work)|breaker|மின்|current velai/i],
  ['Excavation', /excavat|trench|digg?ing|\bdig\b|earth ?work|பள்ளம்|தோண்ட|அகழ்|kuzhi|pallam/i],
  ['Lifting', /\blift(ing)?\b|crane|rigging|\bsling|hoist|கிரேன்|தூக்க/i],
  ['Cold work', /cold work/i],
  ['General work', /general work/i],
]

/** The company permit a piece of text names, or null. Explicit permit names win over the work they cover. */
export function permitTypeIn(text) {
  const value = String(text ?? '')
  for (const name of permitTypeNames()) if (new RegExp(`\\b${name}\\b`, 'i').test(value)) return name
  for (const [name, pattern] of PERMIT_WORDS) if (pattern.test(value)) return name
  return null
}

// ---------- Processes ----------

// Separation of duties for permits, as enforced by slotGate() in server/permit-document.mjs.
const PERMIT_SEPARATION = {
  safety_check_permit: 'A different person from the one who requested the permit must do the safety check.',
  approve_permit: 'A different person from the requester and from the safety checker must approve it.',
  extend_permit: 'A different person from the requester must extend it.',
  close_permit: 'The permit must be handed back first, and a different person from the one who handed it back must close it.',
}
const PERMIT_MAIN_PATH = ['request_permit', 'safety_check_permit', 'approve_permit', 'activate_permit', 'hand_back_permit', 'close_permit']

const stateLabelOf = (workflow, id) => workflow.states.find((state) => state.id === id)?.label ?? id
const fieldLabel = (type, key) => fieldDefinition(type, key)?.label ?? key

function permitProcess() {
  const steps = new Map()
  for (const [from, transitions] of Object.entries(PERMIT_TRANSITIONS)) {
    if (from === 'Pending approval' || from === 'Expiring') continue
    for (const transition of transitions) {
      const existing = steps.get(transition.action)
      if (existing) {
        if (!existing.from.includes(from)) existing.from.push(from)
        // Hand-back and extension keep the status they start from; merged over several states that is no single target.
        if (transition.to !== from) existing.keeps = false
        for (const role of transition.roles) if (!existing.roles.includes(role)) existing.roles.push(role)
        continue
      }
      const slot = transition.sign ? SIGNATURE_SLOTS[transition.sign] : null
      steps.set(transition.action, {
        action: transition.action,
        label: PERMIT_ACTION_LABELS[transition.action] ?? transition.action,
        from: [from],
        to: transition.to,
        keeps: transition.to === from,
        roles: [...transition.roles],
        confirm: (transition.evidence ?? []).map((key) => PERMIT_EVIDENCE_LABELS[key] ?? confirmationLabel(key)),
        requires: [],
        asks: [],
        reason: Boolean(transition.reason),
        reasonLabel: '',
        independent: PERMIT_SEPARATION[transition.action] ?? '',
        hint: '',
        signs: slot ? { box: slot.label, signer: slot.role, statement: slot.statement } : null,
      })
    }
  }
  const all = [...steps.values()].map(({ keeps, ...step }) => ({ ...step, to: keeps ? '' : step.to, who: step.roles.map(roleLabel) }))
  return {
    type: 'permit',
    label: registers.permit?.label ?? 'Work Permit',
    purpose: 'A permit to work controls a high-risk job: it is requested, safety-checked and approved before work starts, displayed at the work spot while work goes on, then handed back and closed.',
    states: ['Draft', 'Submitted', 'Safety checked', 'Approved', 'Active', 'Suspended', 'Expired', 'Closed', 'Cancelled'],
    steps: all,
    mainPath: PERMIT_MAIN_PATH.map((action) => all.find((step) => step.action === action)).filter(Boolean),
    procedure: {},
    note: 'Every permit step is done on the permit document, which collects the signature and checks the checklist in the same step.',
  }
}

function workflowProcess(type) {
  const workflow = catalogWorkflow(type)
  if (!workflow) return null
  const actionLabel = (action) => workflow.transitions.find((transition) => transition.action === action)?.label ?? action
  const steps = workflow.transitions.map((transition) => ({
    action: transition.action,
    label: transition.label,
    from: transition.from.map((id) => stateLabelOf(workflow, id)),
    to: stateLabelOf(workflow, transition.to),
    fromIds: [...transition.from],
    toId: transition.to,
    roles: [...transition.roles],
    who: transition.roles.map(roleLabel),
    confirm: transition.evidence.map(confirmationLabel),
    requires: transition.requires.map((key) => fieldLabel(type, key)),
    asks: transition.asks.map((key) => fieldLabel(type, key)),
    reason: transition.reason,
    reasonLabel: transition.reasonLabel,
    independent: transition.independentOf.length ? `A different person from the one who did “${joinList(transition.independentOf.map(actionLabel), 'or')}” must do this step.` : '',
    hint: transition.hint,
    tone: transition.tone,
    signs: null,
  }))
  // The usual route from the first state to the end: at each state take the forward step that moves on the least.
  const stepOf = (id) => workflow.states.find((state) => state.id === id)?.step ?? 0
  const first = resolveState(workflow, registers[type]?.initialStatus)?.state ?? workflow.states[0]
  const mainPath = []
  let current = first?.id
  const seen = new Set()
  while (current && !seen.has(current) && mainPath.length < 12) {
    seen.add(current)
    const forward = steps
      .filter((step) => step.fromIds.includes(current) && stepOf(step.toId) > stepOf(current) && !step.reason)
      .sort((a, b) => stepOf(a.toId) - stepOf(b.toId))
    const next = forward[0] ?? steps.filter((step) => step.fromIds.includes(current) && stepOf(step.toId) > stepOf(current)).sort((a, b) => stepOf(a.toId) - stepOf(b.toId))[0]
    if (!next) break
    mainPath.push(next)
    current = next.toId
  }
  const procedure = Object.fromEntries(workflow.states.map((state) => [state.label, procedureFor(workflow, state.id)]).filter(([, entry]) => entry))
  return {
    type,
    label: registers[type]?.label ?? type,
    purpose: procedurePurpose(workflow),
    states: workflow.states.map((state) => state.label),
    steps,
    mainPath,
    procedure,
    note: '',
  }
}

const processCache = new Map()

/** Who does which step of a register's workflow, what each step needs, and the usual route to closing it. */
export function processFor(type) {
  if (!registers[type]) return null
  if (!processCache.has(type)) processCache.set(type, type === 'permit' ? permitProcess() : workflowProcess(type))
  return processCache.get(type)
}

// Verbs people use for workflow steps, matched against step actions and labels.
const STEP_VERBS = [
  ['close', /\bclos(e|ed|es|ing|ure)\b|close pann|மூட|mooda|moodu/i, /clos/i],
  ['approve', /\bapprov(e|al|als|ed|es|ing)\b|\bauthori[sz]e|\bissue[sd]?\b|sign(s|ed)? off|ஒப்புதல்|அங்கீகர|approve pann|oppudhal/i, /approv|issue/i],
  ['verify', /\bverif(y|ied|ies|ication)\b|\beffective(ness)?\b|சரிபார்|check the fix/i, /verif|effective/i],
  ['assign', /\bassign(ed|ing)?\b|\ballocat/i, /assign/i],
  ['check', /safety check|\bcheck(s|ed|ing)?\b/i, /check/i],
  ['request', /\bsubmit(s|ted|ting)?\b|\brequest(s|ed|ing)?\b|\bapply\b|send (it )?for/i, /request|submit|sent for/i],
  ['start', /\bstart(s|ed|ing)?\b|\bactivat|\bbegin|\bcommence/i, /start|activat|work started|begin/i],
  ['extend', /\bextend|extension/i, /extend|extension/i],
  ['suspend', /\bsuspend|\bstop(ped)? work\b/i, /suspend|stop/i],
  ['resume', /\bresum|\brestart/i, /resum|restart/i],
  ['handback', /hand ?(it )?back|handover|hand over/i, /hand_back|handed back|hand back/i],
  ['cancel', /\bcancel/i, /cancel/i],
  ['reject', /\breject|send (it )?back|return(ed)? for/i, /reject|send_back|send back|sent back/i],
  ['investigate', /investigat|root cause/i, /investigat|root cause/i],
  ['implement', /\bimplement|mark(ed)? done|action taken/i, /implement|action taken|complete/i],
]

/** The step verb a question asks about ("close", "approve" …), or null. */
export function stepVerbIn(text) {
  for (const [verb, pattern] of STEP_VERBS) if (pattern.test(String(text ?? ''))) return verb
  return null
}

/** Steps of a process that match a verb, best first. */
export function stepsForVerb(process, verb) {
  if (!process || !verb) return []
  const entry = STEP_VERBS.find(([name]) => name === verb)
  if (!entry) return []
  const pattern = entry[2]
  return process.steps.filter((step) => pattern.test(step.action) || pattern.test(step.label))
}

// ---------- Search index ----------

const FIELD_WEIGHT = { title: 3, keywords: 3, summary: 1.5, body: 1 }
const docs = []
const postings = new Map()
const latinVocabulary = new Map()
const tamilVocabulary = []
// Words as written in the guidance (sound-alike spelling, not stemmed), each with its index key, by first letter.
const surfaceVocabulary = new Map()

function addDoc(doc) {
  const index = docs.length
  docs.push(doc)
  for (const [field, text] of Object.entries(doc.fields)) {
    const weight = FIELD_WEIGHT[field]
    for (const key of new Set(contentKeys(text))) {
      let list = postings.get(key)
      if (!list) {
        list = new Map()
        postings.set(key, list)
        if (TAMIL.test(key)) tamilVocabulary.push(key)
        else {
          const bucket = latinVocabulary.get(key[0]) ?? []
          bucket.push(key)
          latinVocabulary.set(key[0], bucket)
        }
      }
      const previous = list.get(index)
      list.set(index, previous ? Math.max(previous, weight) + 0.2 : weight)
    }
    for (const word of contentWords(text)) {
      const key = termKey(word)
      if (TAMIL.test(key) || word.length < 4) continue
      const surface = phonetic(word)
      const bucket = surfaceVocabulary.get(surface[0]) ?? new Map()
      if (!bucket.has(surface)) bucket.set(surface, key)
      surfaceVocabulary.set(surface[0], bucket)
    }
  }
  doc.phrases = doc.keywords
    .map((keyword) => ({ keyword, tamil: TAMIL.test(keyword), keys: contentKeys(keyword), text: normaliseText(keyword) }))
    .filter((phrase) => phrase.tamil || phrase.keys.length > 1)
}

const flatten = (topic) => [
  ...(topic.before ?? []), ...(topic.controls ?? []), ...(topic.stopWork ?? []), ...(topic.ppe ?? []),
  ...(topic.list?.items ?? []), topic.list?.title ?? '', topic.formula ?? '', topic.permitNote ?? '',
  ...(topic.extra ?? []).flatMap((block) => block.points ?? []),
].join(' \n ')

for (const topic of topics) {
  addDoc({
    kind: 'guidance', id: `topic:${topic.id}`, title: topic.title, topicId: topic.id, register: topic.register, permitType: topic.permitType,
    keywords: topic.keywords,
    fields: { title: topic.title, keywords: topic.keywords.join(' \n '), summary: topic.summary, body: flatten(topic) },
  })
}

for (const definition of PERMIT_TYPES) {
  const title = `${definition.title} checklist`
  const keywords = [definition.type, `${definition.type} permit`, `${definition.type} checklist`, definition.sourceForm ?? ''].filter(Boolean)
  addDoc({
    kind: 'checklist', id: `checklist:${definition.type}`, title, permitType: definition.type, register: 'permit',
    keywords,
    fields: { title, keywords: [...keywords, ...(definition.hazards ?? [])].join(' \n '), summary: '', body: definition.checklist.map((item) => item.text).join(' \n ') },
  })
}

const processTypes = new Set(['permit', ...catalogTypes()])
for (const type of processTypes) {
  const register = registers[type]
  const process = processFor(type)
  if (!register || !process) continue
  const title = `${register.label} procedure`
  const keywords = [register.label, type.replace(/_/g, ' ')]
  const body = [
    process.purpose,
    ...process.steps.map((step) => `${step.label} ${step.confirm.join(' ')} ${step.requires.join(' ')} ${step.asks.join(' ')} ${step.hint}`),
    ...Object.values(process.procedure).flatMap((entry) => [...(entry.do ?? []), ...(entry.evidence ?? [])]),
  ].join(' \n ')
  addDoc({
    kind: 'procedure', id: `procedure:${type}`, title, register: type, permitType: '',
    keywords,
    fields: { title, keywords: keywords.join(' \n '), summary: process.purpose, body },
  })
}

const docCount = docs.length
const idf = (key) => {
  const df = postings.get(key)?.size ?? 0
  return Math.log(1 + (docCount - df + 0.5) / (df + 0.5))
}

/** Index words a query word can stand for: itself, a Tamil word it starts or ends, or a near spelling. */
function expand(key, word = '') {
  if (postings.has(key)) {
    const out = [{ key, factor: 1 }]
    if (TAMIL.test(key)) for (const word of tamilVocabulary) if (word !== key && word.length >= 3 && key.length >= 3 && (word.startsWith(key) || key.startsWith(word))) out.push({ key: word, factor: 0.8 })
    return out
  }
  if (TAMIL.test(key)) {
    return tamilVocabulary
      .filter((word) => (key.startsWith(word) && word.length >= 3) || (word.startsWith(key) && key.length >= 3))
      .map((word) => ({ key: word, factor: 0.8 }))
  }
  if (key.length < 4 || /\d/.test(key)) return []
  // The word as typed is in the guidance, only stemmed differently ("harnes" is how "harness" sounds): not a typo.
  const surface = word.length >= 4 ? phonetic(word) : ''
  const same = surface ? surfaceVocabulary.get(surface[0])?.get(surface) : null
  if (same && postings.has(same)) return [{ key: same, factor: 1 }]
  // Near spellings only for longer words: four-letter words are too easily one letter from another ("taxi", "tani").
  if (key.length < 5 && surface.length < 5) return []
  const best = new Map()
  const offer = (candidate, factor) => { if ((best.get(candidate) ?? 0) < factor) best.set(candidate, factor) }
  const max = key.length >= 7 ? 2 : 1
  for (const candidate of key.length >= 5 ? latinVocabulary.get(key[0]) ?? [] : []) {
    if (candidate.length >= 5 && key.length >= 5 && (candidate.startsWith(key) || key.startsWith(candidate))) { offer(candidate, 0.6); continue }
    const distance = editDistance(key, candidate, max)
    if (distance <= max) offer(candidate, distance === 1 ? 0.7 : 0.45)
  }
  // The word as typed against the words as written, before stemming: "excavaton" meets "excavation".
  if (surface.length >= 5) {
    const surfaceMax = surface.length >= 7 ? 2 : 1
    for (const [form, candidate] of surfaceVocabulary.get(surface[0]) ?? []) {
      if (form === surface) { offer(candidate, 0.8); continue }
      const distance = editDistance(surface, form, surfaceMax)
      if (distance <= surfaceMax) offer(candidate, distance === 1 ? 0.7 : 0.45)
    }
  }
  return [...best].map(([candidate, factor]) => ({ key: candidate, factor }))
}

// Where the work is ("near gate", "at the block") says nothing about the job, so those words count for little.
// Places that are hazards themselves (roof, sump, pit, shaft, tank) are not in this list.
const LOCATION_WORD = /^(?:near|at|in|on|by|beside|behind|opposite|outside|inside|around)$/
const PLACE_NOUN = new Set(['gate', 'block', 'zone', 'deck', 'level', 'floor', 'bay', 'pier', 'grid', 'wing', 'basement', 'yard', 'core', 'podium', 'span', 'ramp', 'station', 'road', 'area', 'site', 'room', 'store', 'office', 'entrance', 'plot', 'sector', 'phase', 'side'])
function placeKeys(query) {
  const words = wordsOf(query)
  const out = new Set()
  for (let index = 0; index < words.length - 1; index += 1) {
    if (!LOCATION_WORD.test(words[index])) continue
    const next = words[index + 1] === 'the' ? words[index + 2] : words[index + 1]
    if (next && PLACE_NOUN.has(next)) out.add(termKey(next))
  }
  return out
}

/**
 * Search topics, procedures and permit checklists. Title and keyword hits count more than body text,
 * and a keyword phrase found whole in the question ("hot work", "தொட்டி") adds a bonus.
 * Returns [{ kind, id, title, score, titleHits, topicId?, register?, permitType? }], best first.
 */
export function searchKnowledge(query, { kinds = null, limit = 5, prefer = {} } = {}) {
  const typed = new Map()
  for (const word of contentWords(query)) { const key = termKey(word); if (!typed.has(key)) typed.set(key, word) }
  const keys = [...typed.keys()]
  if (!keys.length) return []
  const places = placeKeys(query)
  const placeOnly = keys.every((key) => places.has(key))
  const workKeys = placeOnly ? keys.length : keys.filter((key) => !places.has(key)).length
  const scores = new Map()
  const strong = new Map()
  for (const key of keys) {
    const perDoc = new Map()
    const placeFactor = places.has(key) && !placeOnly ? 0.25 : 1
    for (const { key: word, factor } of expand(key, typed.get(key))) {
      const list = postings.get(word)
      if (!list) continue
      const weight = idf(word) * factor * placeFactor
      for (const [index, fieldWeight] of list) {
        const value = weight * fieldWeight
        const previous = perDoc.get(index)
        if (!previous || value > previous.value) perDoc.set(index, { value, strong: fieldWeight >= FIELD_WEIGHT.keywords })
      }
    }
    for (const [index, { value, strong: isStrong }] of perDoc) {
      scores.set(index, (scores.get(index) ?? 0) + value)
      if (isStrong && placeFactor === 1) strong.set(index, (strong.get(index) ?? 0) + 1)
    }
  }
  const text = normaliseText(query)
  const queryKeys = contentKeys(query)
  const containsSequence = (sequence) => {
    for (let start = 0; start + sequence.length <= queryKeys.length; start += 1) {
      if (sequence.every((key, offset) => queryKeys[start + offset] === key)) return true
    }
    return false
  }
  for (const [index, doc] of docs.entries()) {
    let bonus = 0
    for (const phrase of doc.phrases) {
      if (phrase.tamil ? text.includes(phrase.text) : containsSequence(phrase.keys)) bonus = Math.max(bonus, 2.5 + phrase.keys.length)
    }
    if (bonus) scores.set(index, (scores.get(index) ?? 0) + bonus)
  }
  const results = []
  for (const [index, score] of scores) {
    const doc = docs[index]
    if (kinds && !kinds.includes(doc.kind)) continue
    let total = score * (1 + 0.5 * ((strong.get(index) ?? 0) / workKeys))
    if (prefer.permitType && doc.permitType === prefer.permitType) total = total * 1.3 + 1
    if (prefer.register && doc.register === prefer.register) total = total * 1.15 + 0.5
    if (prefer.kind && doc.kind === prefer.kind) total += 1.5
    results.push({
      kind: doc.kind, id: doc.id, title: doc.title, score: Number(total.toFixed(3)), titleHits: strong.get(index) ?? 0,
      topicId: doc.topicId ?? null, register: doc.register || null, permitType: doc.permitType || null,
    })
  }
  return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit)
}

/** The best guidance topic for a question, or null when nothing matches well enough to answer from. */
export function bestTopic(query, { minScore = 4, prefer = {} } = {}) {
  const [top] = searchKnowledge(query, { kinds: ['guidance'], limit: 1, prefer })
  return top && top.score >= minScore && top.titleHits > 0 ? { ...top, topic: topicById(top.topicId) } : null
}

/**
 * Model-facing results from the safety knowledge base, company permit checklists and (when asked for)
 * register procedures. Each result keeps its source so the model can reason over it and cite it.
 */
export function guidanceForModel(query, { limit = 3, kinds = ['guidance', 'checklist'] } = {}) {
  const hits = searchKnowledge(String(query ?? ''), { kinds, limit })
  if (!hits.length) return { error: 'No guidance matches.' }
  return {
    results: hits.map((hit) => {
      if (hit.kind === 'checklist') {
        const checklist = checklistFor(hit.permitType)
        return checklist
          ? { kind: 'checklist', title: hit.title, checklist: checklist.form, source: SOURCE_COMPANY, hazards: checklist.hazards, ppe: checklist.ppe, required: checklist.items.filter((item) => item.mandatory).map((item) => item.text).slice(0, 10) }
          : { title: hit.title }
      }
      if (hit.kind === 'procedure') {
        const process = processFor(hit.register)
        return process
          ? {
            kind: 'procedure', title: hit.title, source: SOURCE_SENTRAVA, purpose: process.purpose,
            steps: process.steps.slice(0, 12).map((step) => ({
              step: step.label, doneBy: step.who, needs: step.requires.length ? step.requires : undefined,
              confirms: step.confirm.length ? step.confirm : undefined, separation: step.independent || undefined,
            })),
            note: process.note || undefined,
          }
          : { title: hit.title }
      }
      const topic = topicById(hit.topicId ?? hit.id)
      if (!topic) return { title: hit.title }
      return {
        kind: 'guidance', title: topic.title, source: topic.source, summary: topic.summary, before: (topic.before ?? []).slice(0, 4), controls: (topic.controls ?? []).slice(0, 4),
        stopWork: (topic.stopWork ?? []).slice(0, 4), ppe: topic.ppe ?? [], permit: topic.permitType || undefined, permitNote: topic.permitNote || undefined,
        formula: topic.formula || undefined,
      }
    }),
  }
}
