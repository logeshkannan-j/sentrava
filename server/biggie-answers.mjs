// Biggie's answers: how each kind of question is written up — safety guidance, a workflow, a mixed
// "can we start?" question, a figure explained, records counted, listed, grouped or compared, what changed,
// the briefing and draft records. Every figure is counted here from the records the caller may see.
import { registers } from './registers.mjs'
import { monthName, reportAnswer } from './report-summary.mjs'
import { validateRecord } from './validation.mjs'
import { siteDay } from './site-time.mjs'
import { catalogWorkflow, resolveState } from './workflow-catalog.mjs'
import { LIVE_PERMIT, WAITING_PERMIT, buildBriefing, pastPermitAdvice, pastValidity } from './biggie-briefing.mjs'
import { SOURCE_COMPANY, SOURCE_GENERAL, SOURCE_SENTRAVA, checklistFor, joinList, permitTypeIn, processFor, roleLabel, stepsForVerb, topicById } from './biggie-knowledge.mjs'
import { moreLine, phrase, roleCannotCreate, roleCannotSee } from './biggie-language.mjs'
import {
  addDays, ageIn, areasIn, daysBetween, detailPairs, inSpan, isFinished, isOpen, isOverdue, labelOf, monthLabel, navKeyFor, periodIn,
  personIn, pickSources, plural, previousMonth, recordHasPerson, recordLine, recordMatchesAreas, recordWord, shortDate,
} from './biggie-records.mjs'

// ---------- Small writing helpers ----------

const bullets = (lines) => lines.filter(Boolean).map((line) => `• ${line}`).join('\n')
const section = (heading, lines) => (lines.filter(Boolean).length ? `${heading}:\n${bullets(lines)}` : '')
const paragraphs = (...parts) => parts.flat().filter((part) => typeof part === 'string' && part.trim()).join('\n\n')
const article = (word) => (/^[aeiou]/i.test(word) && !/^(eu|one|use|uni)/i.test(word) ? 'an' : /^(NCR|LOTO|MEWP)\b/.test(word) ? 'an' : 'a')
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`)
// "Before you start (Hot Work Permit)", or with a dash when the form name has its own brackets.
const withForm = (label, form) => (String(form).includes('(') ? `${label} — ${form}` : `${label} (${form})`)
// "Work Permit" → "work permit", but "NCR" and "PPE & Material Request" keep their capitals where they are acronyms.
const lowerLabel = (label) => String(label).split(' ').map((word) => (/^[A-Z]{2,}$/.test(word) ? word : word.toLowerCase())).join(' ')
const capital = (text) => (text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text)
const sentence = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`)
const navAction = (type) => {
  const target = navKeyFor(type)
  return target ? { label: `Open ${labelOf(type)}`, action: 'navigate', target } : null
}
const promptAction = (label, prompt = label) => ({ label, action: 'prompt', prompt })
const actions = (...items) => items.flat().filter(Boolean).slice(0, 4)

export function reply(content, meta = {}) {
  return { content: String(content).replace(/\n{3,}/g, '\n\n').trim(), meta }
}

const safetyLine = (lang) => phrase('safetyFirst', lang)

// Open in the sense the dashboard counts: anything not closed, for the registers the dashboard counts that way.
const DASHBOARD_OPEN = new Set(['observation', 'ncr', 'incident'])
export const isOpenFor = (record) => (DASHBOARD_OPEN.has(record.type) ? record.status !== 'Closed' && record.status !== 'Cancelled' : isOpen(record))

// ---------- Access ----------

export function accessDenied(ctx, type) {
  return reply(roleCannotSee(ctx.roleLabel, labelOf(type), ctx.lang), {
    focusType: null,
    suggestedActions: actions(promptAction('Today’s briefing', 'Give me today’s safety briefing')),
    context: { intent: 'denied', type },
  })
}

// ---------- Guidance ----------

function topicSources(topic, checklist) {
  const names = []
  const add = (name) => { if (name && !names.includes(name)) names.push(name) }
  add(topic.source === SOURCE_COMPANY && checklist ? withForm(SOURCE_COMPANY, checklist.form) : topic.source)
  for (const block of topic.extra ?? []) add(block.source === SOURCE_COMPANY && block.from ? withForm(SOURCE_COMPANY, block.from) : block.source)
  return names
}

// "Can we lift in the rain?": the stop-work point about that weather is the answer, quoted as written.
const WEATHER = [
  [/\brain(?:s|ing|y|fall)?\b|மழை|\bmazhai\b/i, /\brain/i],
  [/\bwind(?:s|y)?\b|\bgusts?\b|காற்று|\bkaatru\b/i, /\bwind/i],
  [/\blightning\b|\bthunder(?:storms?)?\b|மின்னல்|\bminnal\b/i, /lightning|thunder/i],
  [/\bstorms?\b|\bcyclone\b|புயல்|\bpuyal\b/i, /storm|bad (?:weather|conditions)/i],
]
const WEATHER_OVER = /\b(?:stopped|after the rain|no rain|once the rain)\b|மழை நின்ற/i
const YES_NO = /^(?:can|could|may|is it|is the|are we|should we|shall we|do we|ok to|okay to)\b|\b(?:can|could|may) (?:we|i|they|the|a|you)\b|லாமா|\bpannalaam(?:a|aa)\b|\bseyyalaam(?:a|aa)\b/i

function weatherLead(ctx, topic) {
  if (WEATHER_OVER.test(ctx.text)) return ''
  const asked = WEATHER.filter(([ask]) => ask.test(ctx.text))
  if (!asked.length) return ''
  const find = (item) => (item?.stopWork ?? []).find((line) => asked.some(([, inLine]) => inLine.test(line)))
  let from = topic
  let hit = find(topic)
  if (!hit) {
    from = topicById('weather')
    hit = find(from)
  }
  if (!hit) return ''
  // A plain "no" only where the company checklist itself rules the weather out ("no rain, no lightning");
  // general guidance depends on limits such as the crane maker's wind speed.
  const no = from?.source === SOURCE_COMPANY && YES_NO.test(ctx.text.trim())
  if (ctx.lang === 'ta') return `${no ? 'இல்லை. ' : ''}இப்படி இருந்தால் வேலையை நிறுத்துங்கள்: ${hit}`
  if (ctx.lang === 'tanglish') return `${no ? 'Illa. ' : ''}Idhu irundha velaiya niruthunga: ${hit}`
  return `${no ? 'No. ' : ''}Stop the work if: ${sentence(hit)}`
}

/** A safety topic, written for the question: the summary first, then the checks, stop-work points, PPE and permit. */
export function guidanceAnswer(ctx, topic, { aspect = null } = {}) {
  const { lang } = ctx
  if (aspect === 'checklist' && topic.permitType) return checklistAnswer(ctx, topic.permitType)
  const checklist = topic.permitType ? checklistFor(topic.permitType) : null
  const procedureTopic = topic.source === SOURCE_SENTRAVA
  const beforeHeading = procedureTopic ? (lang === 'ta' ? 'முதலில்' : lang === 'tanglish' ? 'Mudhalla' : 'First') : topic.source === SOURCE_COMPANY && checklist ? withForm(phrase('before', lang), checklist.form) : phrase('before', lang)
  const controlsHeading = procedureTopic ? (lang === 'ta' ? 'பிறகு' : lang === 'tanglish' ? 'Aprom' : 'Then') : phrase('controls', lang)
  const before = topic.before ?? []
  const controls = topic.controls ?? []
  const stopWork = topic.stopWork ?? []
  const ppeLine = topic.ppe?.length ? `${phrase('ppe', lang)}: ${topic.ppe.join(', ')}.` : ''
  const permitLine = topic.permitType
    ? `${phrase('permit', lang)}: ${topic.permitType}${lang === 'en' ? ' permit' : ''}.${topic.permitNote ? ` ${topic.permitNote}` : ''}`
    : topic.permitNote ? `${phrase('permit', lang)}: ${topic.permitNote}` : ''
  const sourceLine = `${phrase('source', lang)}: ${joinList(aspect && aspect !== 'stop' ? topicSources(topic, checklist).slice(0, 1) : topicSources(topic, checklist))}.`
  const critical = Boolean(topic.permitType || stopWork.length)
  const references = [{ kind: 'guidance', title: topic.title, note: topic.source }]
  if (checklist) references.push({ kind: 'checklist', title: checklist.form, note: SOURCE_COMPANY })
  const steps = [{ kind: 'guidance', label: 'Matched safety guidance', detail: topic.title }]
  if (checklist && topic.source === SOURCE_COMPANY) steps.push({ kind: 'checklist', label: 'Quoted the company permit checklist', detail: checklist.form })
  const related = (topic.related ?? []).map(topicById).filter(Boolean)
  const suggestedActions = actions(
    checklist ? promptAction('Full permit checklist', `Show the ${checklist.type} permit checklist`) : null,
    related.slice(0, 2).map((item) => promptAction(shortTitle(item.title), `Tell me about ${item.title.toLowerCase()}`)),
    topic.register && ctx.canView(topic.register) ? navAction(topic.register) : null,
  )
  const meta = { references, steps, suggestedActions, context: { intent: 'guidance', topicId: topic.id } }

  let content
  if (aspect === 'ppe') {
    content = paragraphs(topic.ppe?.length ? ppeLine : noPpeLine(topic, lang), permitLine, sourceLine, critical ? safetyLine(lang) : '')
  } else if (aspect === 'stop') {
    content = paragraphs(section(phrase('stopWork', lang), stopWork.length ? stopWork : [noStopLine(lang)]), sourceLine, safetyLine(lang))
  } else if (aspect === 'permit') {
    content = paragraphs(permitLine || noPermitLine(lang), checklist ? `${checklist.form}: ${plural(checklist.items.length, 'check')}, ${checklist.items.filter((item) => item.mandatory).length} of them required.` : '', sourceLine, safetyLine(lang))
  } else {
    const extra = (topic.extra ?? []).flatMap((block) => block.points.map((point) => ({ point, block }))).slice(0, before.length + controls.length >= 6 ? 2 : 4)
    const extraLines = extra.length ? section(lang === 'en' ? 'Also' : phrase('goodPractice', lang), extra.map(({ point }) => point)) : ''
    content = paragraphs(
      weatherLead(ctx, topic),
      lang === 'en' ? '' : `${topic.title}`,
      topic.summary,
      topic.list ? section(topic.list.title, topic.list.items.slice(0, 12)) : '',
      topic.formula ? `${lang === 'ta' ? 'கணக்கிடும் முறை' : lang === 'tanglish' ? 'Calculate panra murai' : 'How it is worked out'}: ${topic.formula}` : '',
      before.length ? `${section(beforeHeading, before.slice(0, 5))}${before.length > 5 ? `\n${moreLine(before.length - 5, lang, topic.source === SOURCE_COMPANY ? 'checklist' : 'more')}` : ''}` : '',
      section(controlsHeading, controls.slice(0, 4)),
      section(phrase('stopWork', lang), stopWork.slice(0, 5)),
      extraLines,
      [ppeLine, permitLine].filter(Boolean).join('\n'),
      sourceLine,
      lang !== 'en' && topic.source !== SOURCE_GENERAL ? phrase('englishLines', lang) : '',
      topic.permitType && ctx.canView('permit') ? `${phrase('nextStep', lang)}: ${nextStepForPermit(topic.permitType, lang)}` : '',
      critical ? safetyLine(lang) : '',
    )
  }
  return reply(content, meta)
}

const shortTitle = (title) => title.split(/[:(]/)[0].trim()
const noPpeLine = (topic, lang) => (lang === 'ta' ? `${topic.title}: தனியாக PPE பட்டியல் இல்லை. வேலைக்கான அனுமதியில் உள்ள PPE-ஐப் பின்பற்றுங்கள்.` : lang === 'tanglish' ? `${topic.title}-ku thaniya PPE list illa. Velaiyoda permit-la irukkura PPE-a follow pannunga.` : `There is no separate PPE list for ${topic.title.toLowerCase()}. Follow the PPE on the permit for the job.`)
const noStopLine = (lang) => (lang === 'ta' ? 'இதற்கான தனி நிறுத்தப் புள்ளிகள் இல்லை; ஆபத்தைக் கண்டால் யார் வேண்டுமானாலும் வேலையை நிறுத்தலாம்.' : lang === 'tanglish' ? 'Idhukku thaniya stop points illa; danger paatha yaar venaalum velaiya niruthalaam.' : 'There are no separate stop-work points for this; anyone who sees danger can stop the work.')
const noPermitLine = (lang) => (lang === 'ta' ? 'இதற்குத் தனி நிறுவன அனுமதி இல்லை. எந்த அனுமதி வேண்டும் என்று உங்கள் பாதுகாப்பு அலுவலரிடம் கேளுங்கள்.' : lang === 'tanglish' ? 'Idhukku thaniya company permit illa. Endha permit venum-nu unga safety officer kitta kelunga.' : 'The company list has no separate permit for this. Ask your safety officer which permit applies.')
function nextStepForPermit(permitType, lang) {
  if (lang === 'ta') return `வேலை தொடங்கும் முன் Work Permit பதிவேட்டில் ${permitType} அனுமதியை எழுப்பி, அதன் சரிபார்ப்புப் பட்டியலை நிரப்புங்கள்.`
  if (lang === 'tanglish') return `Velai start panradhukku munnaadi Work Permits-la ${permitType} permit raise panni, adhoda checklist fill pannunga.`
  return `raise ${article(permitType)} ${permitType} permit in Work Permits and complete its checklist before the work starts.`
}

/** The whole company checklist for one permit type, by section, required items first. */
export function checklistAnswer(ctx, permitType) {
  const { lang } = ctx
  const checklist = checklistFor(permitType)
  if (!checklist) return null
  const required = checklist.items.filter((item) => item.mandatory && item.section !== 'Night work precautions')
  const optional = checklist.items.filter((item) => !item.mandatory && item.section !== 'Night work precautions')
  const night = checklist.items.filter((item) => item.section === 'Night work precautions')
  const head = lang === 'ta'
    ? `${checklist.form}: மொத்தம் ${checklist.items.length} சரிபார்ப்புகள், அவற்றில் ${required.length + night.filter((item) => item.mandatory).length} கட்டாயம்.`
    : lang === 'tanglish'
      ? `${checklist.form}: motham ${checklist.items.length} checks, adhula ${required.length + night.filter((item) => item.mandatory).length} kattayam.`
      : `${checklist.form}: ${plural(checklist.items.length, 'check')}, ${required.length + night.filter((item) => item.mandatory).length} of them required.`
  const content = paragraphs(
    head,
    section(lang === 'ta' ? 'கட்டாயம் — வேலைக்கு முன்' : lang === 'tanglish' ? 'Kattayam — velaikku munnaadi' : 'Required before work starts', required.map((item) => item.text)),
    section(lang === 'ta' ? 'படிவத்தில் மேலும்' : lang === 'tanglish' ? 'Form-la innum' : 'Also on the form', optional.map((item) => item.text)),
    section(lang === 'ta' ? 'இரவு வேலை' : lang === 'tanglish' ? 'Night velai' : 'At night', night.map((item) => item.text)),
    checklist.ppe.length ? `${phrase('ppe', lang)}: ${checklist.ppe.join(', ')}.` : '',
    `${phrase('source', lang)}: ${withForm(SOURCE_COMPANY, checklist.form)}.`,
    lang !== 'en' ? phrase('englishLines', lang) : '',
    safetyLine(lang),
  )
  return reply(content, {
    references: [{ kind: 'checklist', title: checklist.form, note: SOURCE_COMPANY }],
    steps: [{ kind: 'checklist', label: 'Read the company permit checklist', detail: `${checklist.form}: ${plural(checklist.items.length, 'item')}` }],
    suggestedActions: actions(ctx.canView('permit') ? navAction('permit') : null, promptAction('Who approves it?', `Who approves a ${permitType.toLowerCase()} permit?`)),
    context: { intent: 'checklist', permitType },
  })
}

// ---------- Processes ----------

const CANONICAL_PERMIT = { 'Pending approval': 'Submitted', Expiring: 'Active' }

function stepLine(step, index, lang) {
  const unchanged = { en: 'status stays the same', ta: 'நிலை மாறாது', tanglish: 'status maaradhu' }
  const where = step.from.length ? ` (${joinList(step.from, 'or')}${step.to ? ` → ${step.to}` : `; ${unchanged[lang] ?? unchanged.en}`})` : ''
  const parts = [`${index + 1}. ${step.label}${where}. ${phrase('doneBy', lang)}: ${joinList(step.who, 'or')}.`]
  if (step.signs) parts.push(lang === 'en' ? `Signs the “${step.signs.box}” box.` : `“${step.signs.box}”.`)
  if (step.requires.length) parts.push(`${phrase('needs', lang)}: ${joinList(step.requires)}.`)
  if (step.asks.length) parts.push(`${lang === 'en' ? 'Asks for' : phrase('needs', lang)}: ${joinList(step.asks)}.`)
  if (step.confirm.length) parts.push(`${phrase('confirms', lang)}: ${step.confirm.map(sentence).join(' ')}`)
  if (step.reason) parts.push(lang === 'en' ? `Needs a note${step.reasonLabel ? ` (“${step.reasonLabel}”)` : ''}.` : `Note${step.reasonLabel ? ` (“${step.reasonLabel}”)` : ''}.`)
  if (step.independent) parts.push(step.independent)
  return parts.join(' ')
}

/** Who does which step of a register's workflow and what each step needs, from the workflow catalog itself. */
export function processAnswer(ctx, type, verb, { permitType = null, asksWho = false, after = false } = {}) {
  const { lang } = ctx
  const process = processFor(type)
  if (!process || !process.steps.length) return null
  const label = labelOf(type)
  const path = process.mainPath
  const matches = verb ? stepsForVerb(process, verb) : []
  const target = matches.find((step) => path.includes(step)) ?? matches[0] ?? null
  const afterTarget = after && target && path.includes(target) && path.indexOf(target) < path.length - 1
  const route = afterTarget ? path.slice(path.indexOf(target) + 1) : target && path.includes(target) ? path.slice(0, path.indexOf(target) + 1) : target ? [target] : path
  const lead = (() => {
    if (target && asksWho) {
      const who = joinList(target.who, 'or')
      if (lang === 'ta') return `“${target.label}” — ${who} செய்யலாம்.`
      if (lang === 'tanglish') return `“${target.label}” — ${who} pannalaam.`
      if (type === 'permit' && target.signs) return `The ${target.signs.signer.toLowerCase()} does it (“${target.label}”): ${who}.`
      return `“${target.label}” is done by ${who}.`
    }
    if (lang === 'ta') return `${label}: ${route.length} படிகள், வரிசைப்படி.`
    if (lang === 'tanglish') return `${label}: ${route.length} steps, order-a.`
    const goal = target ? target.label.toLowerCase() : 'close'
    if (afterTarget) return `After “${target.label}”, ${article(label)} ${label} goes through ${plural(route.length, 'more step')}:`
    if (target && !path.includes(target)) return `“${target.label}” can be done when ${article(label)} ${lowerLabel(label)} is ${joinList(target.from, 'or')}:`
    return target ? `${capital(`${article(label)} ${label}`)} gets to “${target.label}” in ${plural(route.length, 'step')}:` : `${capital(`${article(label)} ${label}`)} goes through ${plural(route.length, 'step')} to ${goal}:`
  })()
  const lines = route.map((step, index) => stepLine(step, index, lang))
  // Steps that branch off at the target, such as sending work back.
  const side = target ? process.steps.filter((step) => step !== target && step.from.some((from) => target.from.includes(from)) && !path.includes(step)).slice(0, 2) : []
  const sideLine = side.length ? `${lang === 'en' ? 'Other steps at this point' : lang === 'ta' ? 'இந்த நிலையில் மற்ற படிகள்' : 'Indha stage-la vera steps'}: ${side.map((step) => `${step.label} (${joinList(step.who, 'or')})`).join('; ')}.` : ''
  const separation = type === 'permit' && target?.independent && !route.includes(target) ? target.independent : ''
  const checklist = permitType ? checklistFor(permitType) : null
  const checklistLine = type === 'permit' && checklist
    ? (lang === 'en' ? `For ${permitType.toLowerCase()}, the safety check covers the ${checklist.form} checklist: ${plural(checklist.items.length, 'item')}, ${checklist.items.filter((item) => item.mandatory).length} required.` : lang === 'ta' ? `${permitType} அனுமதிக்கு, பாதுகாப்புச் சரிபார்ப்பில் ${checklist.form} பட்டியல் அடங்கும்: ${checklist.items.length} வரிகள், அவற்றில் ${checklist.items.filter((item) => item.mandatory).length} கட்டாயம்.` : `${permitType} permit-ku, safety check-la ${checklist.form} checklist varum: ${checklist.items.length} items, adhula ${checklist.items.filter((item) => item.mandatory).length} kattaayam.`)
    : ''
  const canDo = ctx.role ? route.filter((step) => step.roles.includes(ctx.role)).map((step) => route.indexOf(step) + 1) : []
  // One role may hold several steps, but the catalog's "different person" rules still apply on each record.
  const separate = canDo.length > 1 && route.some((step, index) => step.independent && canDo.includes(index + 1))
  const sameRecord = type === 'permit' ? 'permit' : 'record'
  const separateLine = !separate ? ''
    : lang === 'ta' ? ` ${type === 'permit' ? 'ஒரே அனுமதியில்' : 'ஒரே பதிவில்'}, “வேறு நபர்” தேவைப்படும் படியை வேறொருவர்தான் செய்ய வேண்டும்.`
      : lang === 'tanglish' ? ` Oru ${sameRecord}-la, vera aal venum-nu sollra step-a vera oruthar dhaan pannanum.`
        : ` On one ${sameRecord}, a step that needs a different person must be done by someone else.`
  const roleLine = ctx.role && ctx.roleLabel
    ? lang === 'ta'
      ? (canDo.length ? `உங்கள் பணிநிலை (${ctx.roleLabel}) படி ${canDo.join(', ')} செய்யலாம்.${separateLine}` : `உங்கள் பணிநிலை (${ctx.roleLabel}) இந்தப் படிகளைச் செய்ய முடியாது.`)
      : lang === 'tanglish'
        ? (canDo.length ? `Unga role (${ctx.roleLabel}) step ${canDo.join(', ')} pannalaam.${separateLine}` : `Unga role (${ctx.roleLabel}) indha steps panna mudiyaadhu.`)
        : (canDo.length ? `Your role (${ctx.roleLabel}) can do step${canDo.length === 1 ? '' : 's'} ${joinList(canDo.map(String))}.${separateLine}` : `Your role (${ctx.roleLabel}) cannot do these steps.`)
    : ''
  const content = paragraphs(
    lead,
    lines.join('\n'),
    sideLine,
    separation,
    process.note && type === 'permit' ? process.note : '',
    checklistLine,
    roleLine,
    type === 'permit' ? safetyLine(lang) : '',
  )
  const references = [{ kind: 'procedure', title: `${label} workflow`, note: SOURCE_SENTRAVA }]
  if (checklist) references.push({ kind: 'checklist', title: checklist.form, note: SOURCE_COMPANY })
  return reply(content, {
    focusType: ctx.canView(type) ? type : null,
    references,
    steps: [{ kind: 'procedure', label: 'Read the workflow', detail: `${label}: ${plural(process.steps.length, 'step')}` }, ...(checklist ? [{ kind: 'checklist', label: 'Read the company permit checklist', detail: checklist.form }] : [])],
    suggestedActions: actions(ctx.canView(type) ? navAction(type) : null, ctx.canView(type) ? promptAction(`Open ${recordWord(type, 2)}`, `Show open ${recordWord(type, 2)}`) : null, permitType ? promptAction('Full permit checklist', `Show the ${permitType} permit checklist`) : null),
    context: { intent: 'process', type, verb },
  })
}

/** What can happen next to one record, and who can do it. */
function nextStepsFor(record) {
  const process = processFor(record.type)
  if (!process) return []
  if (record.type === 'permit') {
    const status = CANONICAL_PERMIT[record.status] ?? record.status
    return process.steps.filter((step) => step.from.includes(status))
  }
  const workflow = catalogWorkflow(record.type)
  const state = resolveState(workflow, record.status)?.state
  return state ? process.steps.filter((step) => step.fromIds?.includes(state.id)) : []
}

// ---------- One record ----------

export function recordAnswer(ctx, record) {
  const { lang, today } = ctx
  const register = registers[record.type]
  const details = detailPairs(record).map((pair) => `• ${pair}`)
  const expired = pastValidity(record, today)
  const overdue = !expired && isOverdue(record, today)
  const next = expired ? [] : nextStepsFor(record).filter((step) => !/reject|send.?back|cancel|reopen/i.test(step.action)).slice(0, 2)
  const stalePermit = record.type === 'permit' && !overdue && !expired && record.date && String(record.date).slice(0, 10) < today && !isFinished(record)
  const nextLine = expired
    ? `${phrase('nextStep', lang)}: ${pastPermitAdvice(record, lang)}`
    : next.length
      ? `${phrase('nextStep', lang)}: ${next.map((step) => `${step.label} — ${joinList(step.who, 'or')}`).join('; ')}.`
      : ''
  const content = paragraphs(
    `${register.label} · ${record.code}`,
    [
      `• Title: ${record.name}`,
      `• Status: ${record.status}${expired ? ` — its valid-until date (${shortDate(record.date, today)}) has passed` : overdue ? ` — overdue since ${shortDate(record.date, today)}` : stalePermit ? ` — its valid-until date (${shortDate(record.date, today)}) has passed, so the dates need re-planning before it goes further` : ''}`,
      `• ${register.ownerLabel}: ${record.owner}`,
      `• ${register.dateLabel}: ${record.date}`,
      record.location ? `• Location: ${record.location}` : '',
      record.priority ? `• Priority: ${record.priority}` : '',
      ...details,
    ].filter(Boolean).join('\n'),
    record.description ? `Notes: ${record.description}` : '',
    nextLine,
  )
  return reply(content, {
    sources: pickSources([record]),
    focusType: record.type,
    steps: [{ kind: 'records', label: 'Found the record', detail: `${record.code} in ${register.label}` }],
    suggestedActions: actions(navAction(record.type), next.length ? promptAction(`Who can do “${next[0].label}”?`, `Who can ${next[0].label.toLowerCase()} ${article(register.label)} ${register.label}?`) : null),
    context: { intent: 'record', type: record.type, codes: [record.code] },
  })
}

export function recordNotFound(ctx, code, type) {
  const label = type ? labelOf(type) : 'any register'
  const content = ctx.lang === 'ta'
    ? `${code} என்ற குறிப்பு எண் கொண்ட பதிவு ${label}-இல் நீங்கள் பார்க்கக்கூடிய பதிவுகளில் இல்லை. எதுவும் கற்பனையாக உருவாக்கப்படவில்லை.`
    : ctx.lang === 'tanglish'
      ? `${code}-nu oru record ${label}-la neenga paakka mudiyura records-la illa. Edhuvum make up pannala.`
      : `No ${type ? `${labelOf(type).toLowerCase()} ` : ''}record with reference ${code} exists in the records you can see. Nothing was made up.`
  return reply(content, { focusType: type ?? null, context: { intent: 'record', type, codes: [] } })
}

// ---------- Records: list, count, group, compare ----------

const STATUS_SYNONYMS = [
  [/\bon ?site\b|\binside\b/, 'Inside'],
  [/\bwaiting (for )?approval\b|\bpending approval\b|\bawaiting approval\b/, 'Pending approval'],
]

/** Read the filters a question asks for, against one register's records. */
export function readFilters(ctx, type, text) {
  const lower = String(text).toLowerCase()
  const rows = ctx.records.filter((record) => record.type === type)
  const statuses = [...new Set(rows.map((record) => record.status))].sort((a, b) => b.length - a.length)
  // Permits waiting for a decision, or live: every status that means it, not just the one word asked for.
  const waiting = type === 'permit' && /\bwaiting (for |on )?(approval|sign|signature|a decision)|\b(pending|awaiting) approval|\bnot (yet )?approved|\bto be approved|ஒப்புதலுக்காக|approval-?ku/.test(lower)
  // "Active permits" means the same as the dashboard's active-permit figure: Approved, Active or Expiring.
  const live = type === 'permit' && !waiting && /\blive\b|\bvalid\b|\bin force\b|\bactive\b|நடப்பில்/.test(lower)
  let status = waiting || live ? null : statuses.find((value) => value.toLowerCase() !== 'open' && new RegExp(`\\b${escapeRe(value.toLowerCase())}\\b`).test(lower)) ?? null
  if (!waiting && !live) for (const [pattern, value] of STATUS_SYNONYMS) if (!status && pattern.test(lower) && statuses.includes(value)) status = value
  if (!status && !waiting && !live && /\bclosed\b/.test(lower)) status = statuses.find((value) => /^(closed|completed)$/i.test(value)) ?? null
  const overdue = !status && !waiting && !live && /\boverdue\b|\bpast due\b|\blate\b|தாமத|thamadham|late aayiduchu/.test(lower)
  const open = !status && !overdue && !waiting && !live && /\bopen\b|\bpending\b|\boutstanding\b|\bnot closed\b|\bunresolved\b|திறந்த|mudiyaadha|close aagaadha/.test(lower)
  const areas = areasIn(text)
  const mine = /\b(my|mine|assigned to me|i own|i raised)\b|என்னுடைய|en peyar|ennoda/.test(lower)
  const person = mine ? null : personIn(text, rows)
  const period = periodIn(text, ctx.today)
  const byDue = /\bdue\b|\bexpir|\bvalid\b|\bdeadline\b|\bscheduled\b|\bplanned\b|\bupcoming\b|\bnext\b/.test(lower)
  const age = ageIn(text)
  const priority = (lower.match(/\b(critical|high|medium|low)(?:[- ](?:priority|risk))?\b/) ?? [])[1] ?? null
  const permitType = type === 'permit' ? permitTypeIn(text) : null
  return { rows, statuses, status, overdue, open, waiting, live, areas, mine, person, period, byDue, age, permitType, priority: priority ? capital(priority) : null }
}

// Past its date and not finished. A permit is late while it is live or waiting past its valid-until date — an approved
// permit counts, a draft does not (the same rule as the briefing).
const isLate = (record, today) => (record.type === 'permit' ? isOverdue(record, today) : isOpen(record) && Boolean(record.date) && record.date < today)

function permitNextStep(record, today) {
  const when = shortDate(record.date, today)
  if (WAITING_PERMIT.includes(record.status)) return `re-plan or cancel ${record.code} — its valid-until date (${when}) passed before it was approved.`
  if (record.status === 'Approved') return `cancel ${record.code} — it was never started and its valid-until date (${when}) has passed. Raise a new permit if the work is still needed.`
  return `stop the work under ${record.code}, hand it back and close it — its valid-until date (${when}) has passed.`
}

function applyFilters(ctx, type, filters) {
  const { rows } = filters
  const labels = []
  let selected = rows
  if (filters.status) {
    selected = selected.filter((record) => record.status === filters.status)
    labels.push(filters.status)
  } else if (filters.overdue) {
    selected = selected.filter((record) => isLate(record, ctx.today))
    labels.push('Overdue')
  } else if (filters.open) {
    selected = selected.filter(isOpenFor)
    labels.push('Open')
  } else if (filters.waiting) {
    selected = selected.filter((record) => WAITING_PERMIT.includes(record.status))
    labels.push('Waiting for approval')
  } else if (filters.live) {
    selected = selected.filter((record) => LIVE_PERMIT.includes(record.status))
    labels.push('Live')
  }
  if (filters.permitType) {
    selected = selected.filter((record) => permitMatches(record, filters.permitType))
    labels.push(`${filters.permitType} permits`)
  }
  if (filters.priority) {
    selected = selected.filter((record) => record.priority === filters.priority || record.meta?.risk === filters.priority)
    labels.push(`${filters.priority} priority`)
  }
  if (filters.areas.length) {
    selected = selected.filter((record) => recordMatchesAreas(record, filters.areas))
    labels.push(filters.areas.map((area) => area.label).join(' · '))
  }
  const me = ctx.personName || ctx.ownerName
  if (filters.mine && me) {
    selected = selected.filter((record) => recordHasPerson(record, me))
    labels.push(`yours (${me})`)
  } else if (filters.person) {
    selected = selected.filter((record) => recordHasPerson(record, filters.person))
    labels.push(filters.person)
  }
  if (filters.period) {
    const field = filters.byDue ? 'date' : 'createdAt'
    selected = selected.filter((record) => inSpan(record[field], filters.period))
    labels.push(`${filters.byDue ? `${(registers[type]?.dateLabel ?? 'due').toLowerCase()}` : 'added'} ${filters.period.label}`)
  }
  if (filters.age) {
    selected = selected.filter((record) => isOpenFor(record) && record.createdAt && daysBetween(siteDay(record.createdAt), ctx.today) > filters.age)
    labels.push(`open more than ${plural(filters.age, 'day')}`)
  }
  return { selected, filterLabel: labels.join(', ') }
}

function countLead(ctx, type, selected, total, filters, filterLabel) {
  const word = recordWord(type, total)
  const { lang } = ctx
  if (lang === 'ta') return `${filterLabel ? `${filterLabel}: ` : ''}மொத்தம் ${total} ${labelOf(type)} பதிவுகளில் ${selected.length}.`
  if (lang === 'tanglish') return `${filterLabel ? `${filterLabel}: ` : ''}motham ${total} ${labelOf(type)} records-la ${selected.length}.`
  const onlyStatus = (filters.status || filters.open || filters.overdue || filters.waiting || filters.live) && filterLabel.split(', ').length === 1
  // A permit still marked live after its valid-until date is not live: say so in the count itself.
  const lapsed = type === 'permit' && filters.live ? selected.filter((record) => pastValidity(record, ctx.today)).length : 0
  if (onlyStatus && lapsed) {
    return lapsed === selected.length
      ? `None of the ${total} ${word} is live within its dates: ${selected.length === 1 ? 'the one still marked live is' : `the ${selected.length} still marked live are`} past the valid-until date.`
      : `${selected.length - lapsed} of ${total} ${word} ${selected.length - lapsed === 1 ? 'is' : 'are'} live; ${lapsed} more ${lapsed === 1 ? 'is' : 'are'} still marked live but past the valid-until date.`
  }
  if (onlyStatus) return `${selected.length} of ${total} ${word} ${selected.length === 1 ? 'is' : 'are'} ${filterLabel.toLowerCase()}.`
  if (filterLabel) return `${selected.length} of ${total} ${word} match: ${filterLabel}.`
  return `There ${total === 1 ? 'is' : 'are'} ${plural(total, recordWord(type, 1), recordWord(type, 2))}.`
}

/**
 * Records of one register for a question: answer first (for counts), then the list with the filter applied,
 * a status breakdown and what is overdue. Keeps the wording the WhatsApp channel and older tests rely on.
 */
export function registerAnswer(ctx, type, text, { wantsCount = false, page = 0 } = {}) {
  const { lang, projectName, today } = ctx
  const register = registers[type]
  const filters = readFilters(ctx, type, text)
  const allRows = filters.rows
  const { selected, filterLabel } = applyFilters(ctx, type, filters)
  const overdue = selected.filter((record) => isLate(record, today))
  const counts = new Map()
  for (const record of allRows) counts.set(record.status, (counts.get(record.status) ?? 0) + 1)
  const summary = [...counts.entries()].map(([status, count]) => `${status}: ${count}`).join(' · ')
  const start = page * 8
  const shown = selected.slice(start, start + 8)
  const lines = shown.map((record) => recordLine(record))
  const heading = lang === 'ta'
    ? `${register.label} — ${projectName} நேரடிப் பதிவுகள்:`
    : lang === 'tanglish'
      ? `${register.label} — ${projectName} live records:`
      : `${register.label} — live records for ${projectName}`
  const empty = allRows.length
    ? `No ${lowerLabel(register.label)} records match this filter${filterLabel ? ` (${filterLabel})` : ''}. ${allRows.length} ${lowerLabel(register.label)} record${allRows.length === 1 ? '' : 's'} exist in the authorized project scope.`
    : `No ${lowerLabel(register.label)} records exist in this authorized project scope yet.`
  const filterLine = filterLabel ? `Filter applied from your question: ${filterLabel} (${selected.length} of ${allRows.length}).` : `Showing all ${allRows.length} ${lowerLabel(register.label)} record${allRows.length === 1 ? '' : 's'}.`
  const oldest = overdue.slice().sort((a, b) => a.date.localeCompare(b.date))[0]
  const more = selected.length > start + 8 ? (lang === 'en' ? `…and ${selected.length - start - 8} more. Say “show more” to see them.` : moreLine(selected.length - start - 8, lang, 'more')) : ''
  const next = oldest
    ? `${phrase('nextStep', lang)}: ${lang !== 'en' ? `${oldest.code} (${shortDate(oldest.date, today)}).` : type === 'permit' ? permitNextStep(oldest, today) : `start with ${oldest.code} — it has been overdue since ${shortDate(oldest.date, today)}.`}`
    : allRows.length ? `${phrase('nextStep', lang)}: ${lang === 'en' ? `open the ${register.label} register to update these records with evidence.` : `${register.label} register.`}` : ''
  const content = [
    wantsCount && allRows.length ? countLead(ctx, type, selected, allRows.length, filters, filterLabel) : '',
    wantsCount && allRows.length ? '' : null,
    heading,
    filterLine,
    summary ? `Status breakdown: ${summary}` : '',
    '',
    lines.length ? lines.join('\n') : empty,
    more,
    overdue.length ? `\n${type === 'permit' ? `Past the valid-until date and not closed: ${overdue.length}` : `Overdue: ${overdue.length} item${overdue.length === 1 ? '' : 's'} past the ${register.dateLabel.toLowerCase()} and not closed`} — ${overdue.slice(0, 3).map((record) => record.code).join(', ')}.` : '',
    next ? `\n${next}` : '',
  ].filter((line) => line !== null).join('\n')
  return reply(content, {
    sources: pickSources(selected),
    focusType: type,
    steps: [{ kind: 'records', label: `Searched ${plural(allRows.length, `${lowerLabel(register.label)} record`)}`, detail: filterLabel || 'All records' }],
    suggestedActions: actions(
      navAction(type),
      overdue.length && !filters.overdue ? promptAction(`Overdue ${recordWord(type, 2)}`, `Show overdue ${recordWord(type, 2)}`) : promptAction(`${register.label}: open items`, `Show open ${register.label} records`),
      promptAction(`${register.label}: closed items`, `Show closed ${register.label} records`),
    ),
    context: { intent: 'records', type, query: text, codes: selected.map((record) => record.code).slice(0, 25), page },
  })
}

const GROUP_KEYS = {
  owner: { label: { en: 'person', ta: 'நபர்', tanglish: 'person' }, value: (record) => record.owner || '—' },
  party: { label: { en: 'work party or contractor', ta: 'ஒப்பந்ததாரர்', tanglish: 'contractor' }, value: (record) => record.meta?.workParty || record.meta?.contractor || record.owner || '—' },
  area: { label: { en: 'area', ta: 'பகுதி', tanglish: 'area' }, value: (record) => String(record.location || '').split('·')[0].trim() || 'No location' },
  status: { label: { en: 'status', ta: 'நிலை', tanglish: 'status' }, value: (record) => record.status },
  priority: { label: { en: 'priority', ta: 'முன்னுரிமை', tanglish: 'priority' }, value: (record) => record.priority || 'Medium' },
  permitType: { label: { en: 'permit type', ta: 'அனுமதி வகை', tanglish: 'permit type' }, value: (record) => record.meta?.permitType || 'Not set' },
}

/** "Who has the most open observations?" — counts per person (or contractor, area, status), highest first. */
export function groupAnswer(ctx, type, text, key = 'owner') {
  const { lang } = ctx
  const filters = readFilters(ctx, type, text)
  if (!filters.status && !filters.overdue && !filters.open && !filters.waiting && !filters.live && /\bmost\b|அதிக|adhigam/i.test(text)) filters.open = true
  const { selected, filterLabel } = applyFilters(ctx, type, filters)
  const group = GROUP_KEYS[key] ?? GROUP_KEYS.owner
  const buckets = new Map()
  for (const record of selected) {
    const value = group.value(record)
    if (!buckets.has(value)) buckets.set(value, [])
    buckets.get(value).push(record)
  }
  const ranked = [...buckets.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  const word = recordWord(type, 2)
  const scope = filterLabel ? `${filterLabel.toLowerCase()} ` : ''
  let lead
  if (!ranked.length) {
    lead = lang === 'ta' ? `${filterLabel || labelOf(type)}: பதிவுகள் எதுவும் இல்லை.` : lang === 'tanglish' ? `${filterLabel || labelOf(type)}: records edhuvum illa.` : `There are no ${scope}${word} to count.`
  } else {
    const top = ranked.filter(([, rows]) => rows.length === ranked[0][1].length)
    const names = joinList(top.map(([name]) => name))
    const count = ranked[0][1].length
    if (lang === 'ta') lead = `அதிக ${scope}${labelOf(type)} பதிவுகள்: ${names} — ${count}${top.length > 1 ? ' ஒவ்வொருவருக்கும்' : ''}.`
    else if (lang === 'tanglish') lead = `Adhigama ${scope}${labelOf(type)} records: ${names} — ${count}${top.length > 1 ? ' each' : ''}.`
    else lead = `${names} ${top.length > 1 ? 'have' : 'has'} the most ${scope}${word}: ${count}${top.length > 1 ? ' each' : ''}.`
  }
  const lines = ranked.slice(0, 8).map(([name, rows]) => `${name} — ${rows.length} (${rows.slice(0, 4).map((record) => record.code).join(', ')}${rows.length > 4 ? ', …' : ''})`)
  const content = paragraphs(lead, lines.length ? bullets(lines) : '', lines.length ? `${lang === 'en' ? 'Counted' : phrase('checked', lang)}: ${plural(selected.length, recordWord(type, 1), word)}${filterLabel ? ` (${filterLabel})` : ''}, grouped by ${group.label[lang] ?? group.label.en}.` : '')
  return reply(content, {
    sources: pickSources(selected),
    focusType: type,
    steps: [{ kind: 'records', label: `Grouped ${plural(selected.length, `${labelOf(type).toLowerCase()} record`)}`, detail: `By ${group.label.en}` }, { kind: 'calculation', label: 'Counted per group', detail: ranked.slice(0, 3).map(([name, rows]) => `${name}: ${rows.length}`).join(' · ') || 'Nothing to count' }],
    suggestedActions: actions(navAction(type), ranked[0] ? promptAction(`${ranked[0][0]}’s ${word}`, `Show ${scope}${word} for ${ranked[0][0]}`) : null),
    context: { intent: 'group', type, query: text, key, codes: selected.map((record) => record.code).slice(0, 25) },
  })
}

/** This month against last month (or the period asked for against the one before), counted by the date records were added. */
export function compareAnswer(ctx, type, text) {
  const { lang, today } = ctx
  const rows = ctx.records.filter((record) => record.type === type)
  const period = periodIn(text, ctx.today)
  // "This month against last month" names both: the current month is this one unless only another month is named.
  const namesThisMonth = /\bthis month\b|இந்த மாதம்|indha maasam|intha maasam/i.test(text)
  const currentKey = period?.kind === 'month' && !namesThisMonth ? period.key : today.slice(0, 7)
  const previousKey = previousMonth(currentKey)
  const addedIn = (key) => rows.filter((record) => String(record.createdAt ?? '').slice(0, 7) === key)
  const closedIn = (key) => addedIn(key).filter((record) => isFinished(record))
  const current = addedIn(currentKey)
  const previous = addedIn(previousKey)
  const change = current.length - previous.length
  const word = recordWord(type, 2)
  const lead = lang === 'ta'
    ? `${labelOf(type)}: ${monthLabel(currentKey, 'ta')} — ${current.length}, ${monthLabel(previousKey, 'ta')} — ${previous.length}.`
    : lang === 'tanglish'
      ? `${labelOf(type)}: ${monthLabel(currentKey)} — ${current.length}, ${monthLabel(previousKey)} — ${previous.length}.`
      : `${capital(word)} added: ${current.length} in ${monthLabel(currentKey)} against ${previous.length} in ${monthLabel(previousKey)} (${change === 0 ? 'no change' : `${change > 0 ? 'up' : 'down'} ${Math.abs(change)}`}).`
  const lines = [
    `${monthLabel(currentKey)}: ${current.length} added, ${closedIn(currentKey).length} of them finished`,
    `${monthLabel(previousKey)}: ${previous.length} added, ${closedIn(previousKey).length} of them finished`,
  ]
  const report = ctx.report
  const reportLine = report && ['observation', 'ncr'].includes(type)
    ? `The ${monthName(report.month)} monthly safety report has its own figures for the month: ask “${type === 'ncr' ? 'NCR status' : 'How many observations this month?'}”.`
    : ''
  const content = paragraphs(
    lead,
    bullets(lines),
    lang === 'en' ? 'Counted by the date each record was added to SENTRAVA, from the records you can see.' : '',
    reportLine,
  )
  return reply(content, {
    sources: pickSources(current.length ? current : previous),
    focusType: type,
    steps: [{ kind: 'records', label: `Counted ${labelOf(type).toLowerCase()} records by month added`, detail: `${monthLabel(currentKey)} and ${monthLabel(previousKey)}` }, { kind: 'calculation', label: 'Compared the two months', detail: `${current.length} − ${previous.length} = ${change}` }],
    suggestedActions: actions(navAction(type), promptAction(`Open ${word}`, `Show open ${word}`)),
    context: { intent: 'compare', type, query: text, codes: current.map((record) => record.code).slice(0, 25) },
  })
}

// ---------- What changed ----------

export function changesAnswer(ctx, { type = null, text = '' } = {}) {
  const { lang, today } = ctx
  const period = periodIn(text, today)
  const since = /since yesterday|from yesterday|நேற்றிலிருந்து|netru la irundhu/i.test(text)
  const span = since ? { from: addDays(today, -1), to: today, label: 'since yesterday' } : period ?? { from: addDays(today, -6), to: today, label: 'in the last 7 days' }
  const visible = (recordType) => (!type || recordType === type) && ctx.canView(recordType)
  const rows = ctx.records.filter((record) => visible(record.type))
  const added = rows.filter((record) => inSpan(record.createdAt, span))
  const updated = rows.filter((record) => !inSpan(record.createdAt, span) && inSpan(record.updatedAt, span))
  const events = (ctx.dashboard?.activityFeed ?? []).filter((event) => event.recordType && visible(event.recordType) && inSpan(event.createdAt, span))
  const byType = new Map()
  for (const record of added) byType.set(record.type, (byType.get(record.type) ?? 0) + 1)
  const addedSummary = [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([recordType, count]) => `${labelOf(recordType)} ${count}`).join(', ')
  const eventLines = events.slice(0, 6).map((event) => `${event.recordCode}${event.recordName ? ` · ${event.recordName}` : ''}: ${event.fromStatus || '—'} → ${event.toStatus || '—'}${event.actorRole ? ` (${roleLabel(event.actorRole)}, ${shortDate(event.createdAt, today)})` : ''}`)
  const updatedLines = updated.slice(0, 5).map((record) => `${record.code} · ${record.name} — now ${record.status}`)
  const scope = type ? `${labelOf(type)} ` : ''
  const lead = lang === 'ta'
    ? `${span.label}: ${events.length} நிலை மாற்றங்கள், ${added.length} புதிய ${scope}பதிவுகள், ${updated.length} புதுப்பிக்கப்பட்டவை.`
    : lang === 'tanglish'
      ? `${span.label}: ${events.length} status changes, ${added.length} pudhu ${scope}records, ${updated.length} update aanadhu.`
      : `${capital(span.label)} at ${ctx.projectName}: ${plural(events.length, 'status change')} on the activity feed, ${plural(added.length, `new ${scope.toLowerCase()}record`)} and ${plural(updated.length, `updated ${scope.toLowerCase()}record`)}.`
  const content = paragraphs(
    lead,
    section(lang === 'en' ? 'Status changes' : 'Status', eventLines),
    added.length ? `${lang === 'en' ? 'New records' : 'New'}: ${addedSummary}.` : '',
    section(lang === 'en' ? 'Updated' : 'Update', updatedLines),
    !events.length && !added.length && !updated.length ? (lang === 'en' ? 'Nothing changed in the records you can see.' : '') : '',
  )
  return reply(content, {
    sources: pickSources([...added, ...updated]),
    focusType: type,
    steps: [{ kind: 'records', label: 'Checked what changed', detail: `${span.from} to ${span.to}` }],
    suggestedActions: actions(promptAction('Today’s briefing', 'What should I do today?'), type ? navAction(type) : null),
    context: { intent: 'changes', type, query: text, codes: [...added, ...updated].map((record) => record.code).slice(0, 25) },
  })
}

// ---------- Figures explained ----------

// The same "finished" rule server/index.mjs uses for a restricted role's compliance figure (scopedDashboard).
const DASHBOARD_TERMINAL = /(closed|completed|approved|cancelled|rejected|finalised|published|verified|checked out|exited|issued|resolved|passed|delivered|in stock|in service|received|sent|tagged safe|re-inspected|compliant|certified|calibrated|accepted|released|returned|archived|withdrawn|removed|retired|inactive|^fit$|restricted|unfit|disabled)/i

export const FIGURES = {
  compliance: /\bcomplian|இணக்க/i,
  inspectionRate: /inspection (rate|completion|percentage)|inspections? complet/i,
  safetyScore: /\b(safety |site )?score\b|\brating band\b/i,
  frequencyRate: /\bltifr\b|frequency rate|\btrir\b/i,
  severityRate: /severity rate/i,
  closureRate: /closure rate|close[- ]?out rate|closing rate|percent(age)? closed/i,
  manHours: /man[- ]?hours|man[- ]?days|safe man/i,
  openObservations: /open observations?|observations? open/i,
  overdue: /\boverdue\b/i,
}

export function figureIn(text) {
  for (const [figure, pattern] of Object.entries(FIGURES)) if (pattern.test(text)) return figure
  return null
}

export function explainAnswer(ctx, figure) {
  const { lang, stats, projectName } = ctx
  const steps = []
  const references = []
  let content = ''
  const topic = topicById({ compliance: 'dashboard-compliance', safetyScore: 'safety-score', frequencyRate: 'frequency-rate', severityRate: 'severity-rate', closureRate: 'closure-rate', manHours: 'safe-man-hours' }[figure] ?? '')
  if (topic) references.push({ kind: 'guidance', title: topic.title, note: topic.source })
  if (figure === 'compliance' && stats && stats.compliance !== undefined) {
    const trend = Array.isArray(ctx.dashboard?.safetyTrend) ? ctx.dashboard.safetyTrend : []
    const sum = trend.reduce((total, item) => total + Number(item.score), 0)
    const average = trend.length ? Number((sum / trend.length).toFixed(1)) : null
    const all = ctx.records
    const overdue = all.filter((record) => !DASHBOARD_TERMINAL.test(record.status) && !/^active$/i.test(record.status) && record.date && record.date < ctx.today)
    const restricted = all.length ? Math.max(0, Math.min(100, Math.round(((all.length - overdue.length) / all.length) * 100))) : 100
    if (average !== null && average === Number(stats.compliance)) {
      const last = trend.slice(-2)
      content = paragraphs(
        `Compliance at ${projectName} is ${stats.compliance}%: the average of the ${trend.length} monthly compliance scores recorded for the project, against a ${stats.complianceTarget}% target.`,
        `${lang === 'en' ? 'Monthly scores' : 'Scores'}: ${trend.map((item) => `${item.name} ${item.score}`).join(' · ')}.`,
        `${Number(sum.toFixed(1))} ÷ ${trend.length} = ${average}%.${last.length === 2 ? ` The latest month (${last[1].name}, ${last[1].score}) is ${Math.abs(Number(last[1].score) - Number(last[0].score)).toFixed(1).replace(/\.0$/, '')} points ${Number(last[1].score) >= Number(last[0].score) ? 'up on' : 'down on'} ${last[0].name}.` : ''}`,
      )
      steps.push({ kind: 'report', label: 'Read the monthly compliance scores', detail: `${trend.length} months` }, { kind: 'calculation', label: 'Averaged the scores', detail: `${Number(sum.toFixed(1))} ÷ ${trend.length} = ${average}` })
    } else if (restricted === Number(stats.compliance)) {
      content = paragraphs(
        `For your role, compliance is worked out from the records you can see: the share that are not overdue.`,
        `(${all.length} records − ${overdue.length} overdue) ÷ ${all.length} × 100 = ${restricted}%, against a ${stats.complianceTarget}% target.`,
        overdue.length ? `Overdue now: ${overdue.slice(0, 5).map((record) => record.code).join(', ')}${overdue.length > 5 ? ', …' : ''}.` : '',
      )
      steps.push({ kind: 'records', label: 'Counted your visible records', detail: `${all.length} records, ${overdue.length} overdue` }, { kind: 'calculation', label: 'Worked out the share not overdue', detail: `(${all.length} − ${overdue.length}) ÷ ${all.length} × 100 = ${restricted}` })
    } else {
      content = paragraphs(`The dashboard shows compliance at ${stats.compliance}% for ${projectName}.`, topic ? topic.summary : '', topic?.formula ? `How it is worked out: ${topic.formula}` : '')
    }
  } else if (figure === 'inspectionRate' && stats && stats.inspectionsTotal !== undefined) {
    const value = stats.inspectionsTotal ? Math.round((stats.inspectionsCompleted / stats.inspectionsTotal) * 100) : 100
    content = paragraphs(
      `Inspection completion is ${stats.inspectionRate}%: ${stats.inspectionsCompleted} of ${stats.inspectionsTotal} safety inspections are Completed, Closed or Findings closed.`,
      stats.inspectionsTotal ? `${stats.inspectionsCompleted} ÷ ${stats.inspectionsTotal} × 100 = ${value}% (rounded).` : 'With no inspections recorded, the dashboard shows 100%.',
    )
    steps.push({ kind: 'records', label: 'Counted safety inspections', detail: `${stats.inspectionsTotal} in total` }, { kind: 'calculation', label: 'Worked out the share completed', detail: `${stats.inspectionsCompleted} ÷ ${stats.inspectionsTotal || 1} × 100` })
  } else if (figure === 'safetyScore' && ctx.report) {
    content = paragraphs(reportAnswer(ctx.report, { projectName, lang, section: 'score' }) ?? '', topic?.formula ? `How it is worked out: ${topic.formula}` : '')
    steps.push({ kind: 'report', label: 'Read the monthly safety report', detail: monthName(ctx.report.month) })
    references.push({ kind: 'report', title: `${monthName(ctx.report.month)} monthly safety report` })
  } else if (figure === 'closureRate' || figure === 'openObservations' || figure === 'overdue') {
    const type = /\bncr/i.test(ctx.text) ? 'ncr' : 'observation'
    if (!ctx.canView(type)) return accessDenied(ctx, type)
    const rows = ctx.records.filter((record) => record.type === type)
    const closed = rows.filter((record) => record.status === 'Closed')
    const open = rows.filter(isOpenFor)
    const late = rows.filter((record) => isOverdue(record, ctx.today))
    if (figure === 'closureRate') {
      const rate = rows.length ? Math.round((closed.length / rows.length) * 100) : 0
      content = paragraphs(
        rows.length ? `${capital(recordWord(type, 2))} closure is ${rate}%: ${closed.length} of ${rows.length} are closed.` : `There are no ${recordWord(type, 2)} to work out a closure rate from.`,
        rows.length ? `${closed.length} ÷ ${rows.length} × 100 = ${rate}% (rounded).` : '',
        topic?.controls?.length ? topic.controls[topic.controls.length - 1] : '',
      )
      steps.push({ kind: 'records', label: `Counted ${recordWord(type, 2)}`, detail: `${rows.length} in total, ${closed.length} closed` }, { kind: 'calculation', label: 'Worked out the closure rate', detail: `${closed.length} ÷ ${rows.length || 1} × 100` })
    } else if (figure === 'openObservations') {
      content = paragraphs(
        `${open.length} of ${rows.length} ${recordWord(type, 2)} are open: every one not yet Closed counts, whatever step it is at.`,
        open.length ? bullets(open.slice(0, 8).map((record) => `${record.code} · ${record.name} — ${record.status}`)) : '',
      )
      steps.push({ kind: 'records', label: `Counted ${recordWord(type, 2)} not closed`, detail: `${open.length} of ${rows.length}` })
    } else {
      content = paragraphs(
        `A record is overdue when its ${(registers[type]?.dateLabel ?? 'due date').toLowerCase()} has passed and it is not finished. ${late.length} of ${rows.length} ${recordWord(type, 2)} are overdue today.`,
        late.length ? bullets(late.slice(0, 8).map((record) => `${record.code} · ${record.name} — ${record.status}, due ${record.date}`)) : '',
      )
      steps.push({ kind: 'records', label: `Checked ${recordWord(type, 2)} against today’s date`, detail: `${late.length} overdue` })
    }
  } else if (topic) {
    const manHours = ctx.report?.data?.statistics?.manHours
    content = paragraphs(
      topic.summary,
      topic.formula ? `How it is worked out: ${topic.formula}` : '',
      topic.list ? section(topic.list.title, topic.list.items) : '',
      figure === 'manHours' && manHours?.month !== undefined ? `The ${monthName(ctx.report.month)} report gives ${Number(manHours.month).toLocaleString('en-IN')} man-hours for the month${manHours.cumulative !== undefined ? ` and ${Number(manHours.cumulative).toLocaleString('en-IN')} since the start` : ''}.` : '',
      ['frequencyRate', 'severityRate'].includes(figure) ? 'SENTRAVA does not hold a lost-time injury rate for this project, so I can explain the sum but not give your figure.' : '',
    )
    steps.push({ kind: 'guidance', label: 'Matched the explanation', detail: topic.title })
  }
  if (!content) return null
  return reply(content, {
    steps,
    references,
    suggestedActions: actions(promptAction('Today’s briefing', 'What should I do today?')),
    context: { intent: 'explain', figure },
  })
}

// ---------- Mixed: "can we start …?" ----------

// A permit of this type: its own permit type, or else the type its name describes ("Hot work — welding" is hot work).
const permitMatches = (record, permitType) => (record.meta?.permitType ? record.meta.permitType === permitType : permitTypeIn(record.name) === permitType)

export function mixedAnswer(ctx, { permitType, topic, areas = [], period = null }) {
  const { lang, today } = ctx
  const checklist = permitType ? checklistFor(permitType) : null
  const where = areas.length ? areas.map((area) => area.label).join(' · ') : ''
  const inArea = (record) => !areas.length || recordMatchesAreas(record, areas)
  const steps = []
  const checked = []
  const sources = []
  let lead = ''
  let haveLive = false
  let drafts = []
  if (permitType && ctx.canView('permit')) {
    const permits = ctx.records.filter((record) => record.type === 'permit' && permitMatches(record, permitType) && inArea(record))
    const live = permits.filter((record) => LIVE_PERMIT.includes(record.status) && (!record.date || record.date >= today))
    const waiting = permits.filter((record) => WAITING_PERMIT.includes(record.status))
    drafts = permits.filter((record) => record.status === 'Draft')
    const suspended = permits.filter((record) => record.status === 'Suspended')
    // Still marked live, but past the valid-until date: nobody may work under it.
    const stale = permits.filter((record) => LIVE_PERMIT.includes(record.status) && record.date && record.date < today)
    haveLive = live.length > 0
    steps.push({ kind: 'records', label: `Checked ${permitType.toLowerCase()} permits`, detail: where || 'Whole project' })
    if (live.length) checked.push(...live.slice(0, 3).map((record) => `${record.code} · ${record.name} — ${record.status}, valid until ${record.date}`))
    if (waiting.length) checked.push(...waiting.slice(0, 3).map((record) => `${record.code} · ${record.name} — ${record.status}: not approved yet`))
    if (!live.length && !waiting.length) {
      checked.push(lang === 'ta'
        ? `${where ? `${where}-க்கு ` : ''}${permitType} அனுமதி எதுவும் நடப்பில் இல்லை, ஒப்புதலுக்காகவும் காத்திருக்கவில்லை.`
        : lang === 'tanglish'
          ? `${where ? `${where}-ku ` : ''}${permitType} permit edhuvum live-a illa, approval-kum wait pannala.`
          : `No ${permitType.toLowerCase()} permit${where ? ` for ${where}` : ''} is live or waiting for approval.`)
    }
    for (const record of stale.slice(0, 2)) {
      const past = shortDate(record.date, today)
      checked.push(lang === 'ta'
        ? `${record.code} · ${record.name} — ${record.status}, ஆனால் செல்லுபடி தேதி (${past}) முடிந்துவிட்டது. ${pastPermitAdvice(record, 'ta')}`
        : lang === 'tanglish'
          ? `${record.code} · ${record.name} — ${record.status}, aana valid date (${past}) mudinjiduchu. ${pastPermitAdvice(record, 'tanglish')}`
          : `${record.code} · ${record.name} — ${record.status}, but its valid-until date (${past}) has passed. ${pastPermitAdvice(record, 'en')}`)
    }
    for (const record of drafts.slice(0, 2)) {
      const past = record.date && record.date < today ? shortDate(record.date, today) : ''
      checked.push(lang === 'ta'
        ? `${record.code} · ${record.name} — இன்னும் வரைவு (Draft) நிலையில் உள்ளது${past ? `; அதன் தேதி (${past}) கடந்துவிட்டது` : ''}.`
        : lang === 'tanglish'
          ? `${record.code} · ${record.name} — innum Draft-la irukku${past ? `; date (${past}) poyiduchu` : ''}.`
          : `${record.code} · ${record.name} — still a Draft${past ? `, and its date (${past}) has passed` : ''}. It is not a permit to work until it is safety-checked and approved.`)
    }
    for (const record of suspended.slice(0, 2)) {
      checked.push(lang === 'ta'
        ? `${record.code} · ${record.name} — நிறுத்தி வைக்கப்பட்டுள்ளது (Suspended).`
        : lang === 'tanglish'
          ? `${record.code} · ${record.name} — Suspended-la irukku.`
          : `${record.code} · ${record.name} — Suspended. Work stays stopped until the conditions are rechecked and it is resumed.`)
    }
    sources.push(...live, ...waiting, ...stale.slice(0, 2), ...drafts.slice(0, 2), ...suspended.slice(0, 2))
  }
  if (areas.length && ctx.canView('observation')) {
    const open = ctx.records.filter((record) => record.type === 'observation' && isOpenFor(record) && inArea(record))
    steps.push({ kind: 'records', label: 'Checked open observations', detail: where })
    checked.push(open.length ? `${plural(open.length, 'open observation')} at ${where}: ${open.slice(0, 3).map((record) => `${record.code} (${record.name})`).join(', ')}` : `No open observations mention ${where}.`)
    sources.push(...open)
  }
  if (areas.length && ctx.canView('incident')) {
    const open = ctx.records.filter((record) => record.type === 'incident' && !isFinished(record) && inArea(record))
    if (open.length) checked.push(`${plural(open.length, 'incident')} still open at ${where}: ${open.slice(0, 2).map((record) => record.code).join(', ')}`)
    sources.push(...open)
  }
  if (ctx.canView('worker')) {
    const expired = ctx.records.filter((record) => record.type === 'worker' && record.meta?.validUntil && String(record.meta.validUntil) < today)
    if (expired.length) checked.push(`${plural(expired.length, 'worker')} on the project ${expired.length === 1 ? 'has' : 'have'} passed the “ID valid until” date: ${expired.slice(0, 4).map((record) => record.code).join(', ')}${expired.length > 4 ? ', …' : ''}. Keep them off the job until renewed.`)
  }
  if (ctx.canView('induction')) {
    const late = ctx.records.filter((record) => record.type === 'induction' && /^(scheduled|planned)$/i.test(record.status) && record.date && record.date < today)
    if (late.length) checked.push(`Induction ${late.length === 1 ? 'session' : 'sessions'} not recorded as held: ${late.slice(0, 3).map((record) => `${record.code} (${shortDate(record.date, today)})`).join(', ')}. Only inducted workers go on the job.`)
  }
  if (['Work at height', 'Confined space'].includes(permitType) && ctx.canView('medical_fitness')) {
    const lapsed = ctx.records.filter((record) => record.type === 'medical_fitness' && record.date && record.date < today)
    if (lapsed.length) checked.push(`Medical fitness past its valid-until date: ${lapsed.slice(0, 3).map((record) => record.code).join(', ')}.`)
  }
  const when = period ? ` ${period.label}` : ''
  if (lang === 'ta') lead = haveLive ? `${permitType} அனுமதி உள்ளது; அதன் நிபந்தனைகளுக்குள் மட்டுமே வேலை செய்யலாம்.` : `${where ? `${where}-இல் ` : ''}${permitType ?? ''} அனுமதி ஒப்புதல் பெற்ற பிறகும், கீழே உள்ள சரிபார்ப்புகள் முடிந்த பிறகும் மட்டுமே தொடங்கலாம்.`
  else if (lang === 'tanglish') lead = haveLive ? `${permitType} permit irukku; adhoda conditions-kulla mattum dhaan velai pannalaam.` : `${where ? `${where}-la ` : ''}${permitType ?? ''} permit approve aana apram, keezha irukkura checks mudinja apram dhaan start pannalaam.`
  else lead = haveLive
    ? `Yes, if the work stays within the live ${permitType.toLowerCase()} permit${where ? ` for ${where}` : ''} and its conditions${when ? ` and it is still valid${when}` : ''}.`
    : permitType
      ? `Not until ${article(permitType)} ${permitType.toLowerCase()} permit${where ? ` for ${where}` : ''} is approved and the checks below are done.${period ? ` If that happens before ${period.label === 'today' ? 'the work is due' : period.label}, the work can start ${period.label === 'today' ? 'today' : 'then'}.` : ''}`
      : `Not until the right permit is approved and the checks below are done.`
  const weather = weatherLead(ctx, topic)
  if (weather && permitType) {
    if (lang === 'ta') lead = haveLive
      ? `நல்ல வானிலையில், ${permitType} அனுமதியின் நிபந்தனைகளுக்குள் மட்டுமே வேலை தொடரலாம்.`
      : `நல்ல வானிலையிலும், ${where ? `${where}-இல் ` : ''}${permitType} அனுமதி ஒப்புதல் பெற்று, கீழே உள்ள சரிபார்ப்புகள் முடிந்த பிறகே தொடங்கலாம்.`
    else if (lang === 'tanglish') lead = haveLive
      ? `Nalla weather-la, live ${permitType} permit-oda conditions-kulla mattum dhaan velai pannalaam.`
      : `Nalla weather-la kooda, ${where ? `${where}-la ` : ''}${permitType} permit approve aagi, keezha irukkura checks mudinja apram dhaan start pannalaam.`
    else lead = haveLive
      ? `In good weather, the work can go on within the live ${permitType.toLowerCase()} permit${where ? ` for ${where}` : ''} and its conditions.`
      : `Even in good weather, it needs ${article(permitType)} ${permitType.toLowerCase()} permit${where ? ` for ${where}` : ''} that is approved, and the checks below done.`
  }
  const ownTopic = Boolean(topic?.before?.length) && topic.source === SOURCE_COMPANY && topic.permitType === permitType
  const fromChecklist = !topic?.before?.length && Boolean(checklist)
  const before = topic?.before?.length ? topic.before : checklist ? checklist.items.filter((item) => item.mandatory).map((item) => item.text) : []
  const beforeHeading = (ownTopic || fromChecklist) && checklist ? withForm(phrase('before', lang), checklist.form) : phrase('before', lang)
  const checklistNote = checklist && !ownTopic && !fromChecklist
    ? (lang === 'en' ? `The ${checklist.form} checklist has ${plural(checklist.items.length, 'check')}, ${checklist.items.filter((item) => item.mandatory).length} of them required: ask for the full checklist before work starts.` : lang === 'ta' ? `${checklist.form} பட்டியலில் ${checklist.items.length} வரிகள், அவற்றில் ${checklist.items.filter((item) => item.mandatory).length} கட்டாயம்: வேலை தொடங்கும் முன் முழுப் பட்டியலைக் கேளுங்கள்.` : `${checklist.form} checklist-la ${checklist.items.length} items, adhula ${checklist.items.filter((item) => item.mandatory).length} kattaayam: velai start panradhukku munnaadi full checklist kelunga.`)
    : ''
  const stop = topic?.stopWork ?? []
  if (topic) steps.push({ kind: 'guidance', label: 'Matched safety guidance', detail: topic.title })
  if (checklist) steps.push({ kind: 'checklist', label: 'Read the company permit checklist', detail: checklist.form })
  const content = paragraphs(
    weather,
    lead,
    checked.length ? section(phrase('checked', lang), checked) : '',
    before.length ? `${section(beforeHeading, before.slice(0, 5))}${before.length > 5 ? `\n${moreLine(before.length - 5, lang, ownTopic || fromChecklist ? 'checklist' : 'more')}` : ''}` : '',
    checklistNote,
    section(phrase('stopWork', lang), stop.slice(0, 3)),
    !haveLive && permitType && ctx.canView('permit') ? `${phrase('nextStep', lang)}: ${lang !== 'en' ? nextStepForPermit(permitType, lang) : drafts.length ? `send ${drafts[0].code} for safety check${drafts[0].date && drafts[0].date < today ? ' once its dates are re-planned' : ''}, and get it approved before work starts.` : `raise the ${permitType.toLowerCase()} permit${where ? ` for ${where}` : ''} and get it safety-checked and approved before work starts.`}` : '',
    lang !== 'en' ? phrase('englishLines', lang) : '',
    safetyLine(lang),
  )
  const references = []
  if (checklist) references.push({ kind: 'checklist', title: checklist.form, note: SOURCE_COMPANY })
  if (topic) references.push({ kind: 'guidance', title: topic.title, note: topic.source })
  return reply(content, {
    sources: pickSources(sources),
    focusType: permitType && ctx.canView('permit') ? 'permit' : null,
    steps,
    references,
    suggestedActions: actions(ctx.canView('permit') ? navAction('permit') : null, permitType ? promptAction('Full permit checklist', `Show the ${permitType} permit checklist`) : null, permitType ? promptAction('Who approves it?', `Who approves a ${permitType.toLowerCase()} permit?`) : null),
    context: { intent: 'mixed', permitType, topicId: topic?.id ?? null, codes: sources.map((record) => record.code).slice(0, 25) },
  })
}

// ---------- Briefing ----------

const factLine = (ctx) => {
  const s = ctx.stats ?? {}
  const has = (value) => value !== undefined && value !== null && value !== ''
  const facts = []
  if (has(s.compliance) && ctx.canView('observation')) facts.push(`compliance ${s.compliance}%${has(s.complianceTarget) ? ` (target ${s.complianceTarget}%)` : ''}`)
  if (ctx.canView('permit')) {
    const permits = ctx.records.filter((record) => record.type === 'permit')
    // A permit still marked live after its valid-until date is not a live permit: count it apart.
    const lapsed = permits.filter((record) => pastValidity(record, ctx.today)).length
    const live = permits.filter((record) => LIVE_PERMIT.includes(record.status)).length - lapsed
    const waiting = permits.filter((record) => WAITING_PERMIT.includes(record.status)).length
    facts.push(`${live ? plural(live, 'live permit') : 'no live permits'}${lapsed ? `, ${lapsed} past the valid-until date and not closed` : ''}${waiting ? `, ${waiting} waiting for approval` : ''}`)
  }
  const count = (type) => ctx.records.filter((record) => record.type === type && isOpenFor(record)).length
  if (ctx.canView('observation')) facts.push(plural(count('observation'), 'open observation'))
  if (ctx.canView('ncr')) facts.push(plural(count('ncr'), 'open NCR'))
  if (ctx.canView('incident')) facts.push(plural(count('incident'), 'open incident'))
  if (ctx.canView('worker')) {
    const workers = ctx.records.filter((record) => record.type === 'worker')
    if (workers.length) facts.push(`${workers.filter((record) => record.status === 'Inside').length} of ${plural(workers.length, 'worker')} inside`)
  }
  return facts
}

export function briefingAnswer(ctx) {
  const { lang, projectName } = ctx
  const briefing = buildBriefing({ records: ctx.records, dashboard: ctx.dashboard, projectName, now: ctx.now, canView: ctx.canView, ownerName: ctx.personName || ctx.ownerName, lang })
  const lead = lang === 'ta'
    ? `${projectName} — இன்றைய நிலை, அதிக ஆபத்து உள்ளவை முதலில்:`
    : lang === 'tanglish'
      ? `${projectName} — inniki nilamai, adhiga risk ullavai mudhalla:`
      : `Here is the live position for ${projectName}, riskiest first:`
  const items = briefing.detailed.map((item, index) => `${index + 1}. ${sentence(item.title)} ${item.detail}`)
  const facts = factLine(ctx)
  const top = briefing.detailed.find((item) => item.tone === 'critical' || item.tone === 'warning')
  const next = top
    ? (lang === 'ta' ? `${phrase('nextStep', lang)}: ${top.codes[0] ?? top.title} முதலில்.` : lang === 'tanglish' ? `${phrase('nextStep', lang)}: ${top.codes[0] ?? top.title} mudhalla paarunga.` : `${phrase('nextStep', lang)}: deal with ${top.codes[0] ?? top.title} first${top.codes.length > 1 ? ` — the oldest of the ${top.title}` : ''}.`)
    : ''
  const reportLine = ctx.report ? (lang === 'en' ? `The ${monthName(ctx.report.month)} monthly safety report is also loaded: ask “Summarise this month’s safety report”.` : '') : ''
  const content = paragraphs(
    lead,
    items.join('\n'),
    briefing.total > briefing.detailed.length ? (lang === 'en' ? `${briefing.total - briefing.detailed.length} more ${briefing.total - briefing.detailed.length === 1 ? 'item needs' : 'items need'} attention after these.` : moreLine(briefing.total - briefing.detailed.length, lang, 'more')) : '',
    facts.length ? `${lang === 'ta' ? 'எண்கள்' : lang === 'tanglish' ? 'Figures' : 'Figures'}: ${facts.join(' · ')}.` : '',
    reportLine,
    next,
  )
  return reply(content, {
    sources: pickSources(briefing.sources.length ? briefing.sources : (ctx.dashboard?.alerts ?? []).filter((record) => record?.type && ctx.canView(record.type))),
    steps: [{ kind: 'records', label: `Checked ${plural(ctx.records.filter((record) => ctx.canView(record.type)).length, 'record')}`, detail: 'Permits, findings, incidents, inspections and stock' }, { kind: 'calculation', label: 'Ranked by risk', detail: 'Severity, priority and days overdue' }],
    suggestedActions: actions(briefing.questions.slice(0, 3).map((question) => promptAction(question))),
    context: { intent: 'briefing', codes: briefing.detailed.flatMap((item) => item.codes).slice(0, 25) },
  })
}

// ---------- Greeting and fallbacks ----------

export function greetingAnswer(ctx, suggested) {
  const { lang, projectName, report } = ctx
  const content = lang === 'ta'
    ? `வணக்கம்! நான் Biggie. ${projectName} பற்றி அனுமதிகள், கவனிப்புகள், NCR, சம்பவங்கள், பாதுகாப்பு நடைமுறைகள் அல்லது இன்றைய வேலைகள் பற்றிக் கேட்கலாம். "இன்று நான் என்ன செய்ய வேண்டும்?" என்று முயற்சிக்கவும்.`
    : lang === 'tanglish'
      ? `Vanakkam! Naan Biggie. ${projectName} permits, observations, NCR, incidents, safety rules, inniki velai pathi kekkalaam. "Inniki naan enna pannanum?" try pannunga.`
      : report
        ? `Hello — I'm Biggie, working from the live records and the ${monthName(report.month)} monthly safety report of ${projectName}. Ask me about manpower, observations, injuries, training, NCRs or the site score, or say "Summarise this month's safety report".`
        : `Hello — I'm Biggie, working from the live records of ${projectName}. Ask me about permits, observations, NCRs, incidents, safety rules or how a workflow works, or say "Give me today's briefing".`
  return reply(content, { suggestedActions: suggested, context: { intent: 'greeting' } })
}

export function unknownAnswer(ctx, nearest = [], { request = false } = {}) {
  const { lang } = ctx
  const content = request && lang === 'en'
    ? 'I can’t do that. I work only with SENTRAVA’s records and safety guidance: I can count and list records, brief you on what needs attention, explain a figure, walk through a workflow, or give the checks for a job.'
    : lang === 'ta'
    ? `இதற்கு நீங்கள் பார்க்கக்கூடிய பதிவுகளிலோ என் பாதுகாப்பு வழிகாட்டலிலோ பதில் இல்லை. பதிவுகளைப் பற்றி (எ.கா. "திறந்த கவனிப்புகளைக் காட்டு"), பாதுகாப்பு நடைமுறைகள் அல்லது ஒரு பதிவேட்டின் படிகள் பற்றிக் கேட்கலாம்.`
    : lang === 'tanglish'
      ? `Idhukku neenga paakka mudiyura records-laiyo en safety guidance-laiyo answer illa. Records (eg. "open observations kaattu"), safety rules, illa oru register-oda steps pathi kekkalaam.`
      : `I can't answer that from the records you can see or from the safety guidance I hold. I can count and list records, brief you on what needs attention, explain a figure, walk through a workflow, or give the checks for a job.`
  return reply(paragraphs(content, nearest.length && lang === 'en' ? `Closest topics: ${nearest.map((item) => item.title).join('; ')}.` : ''), {
    suggestedActions: actions(nearest.slice(0, 2).map((item) => promptAction(shortTitle(item.title), `Tell me about ${item.title.toLowerCase()}`)), promptAction('Today’s briefing', 'What should I do today?')),
    context: { intent: 'unknown' },
  })
}

// ---------- Draft records ----------

const PRIORITY_WORDS = [
  ['Critical', /\bcritical|fatal|collapse|fire\b|electrocut|gas leak|explosion|trapped|தீ விபத்து|வெடிப்பு|எரிவாயு கசிவு|சரிந்து/i],
  ['High', /\bfall|height|edge protection|open edge|opening|crane|confined|struck|live (wire|cable)|unguarded|scaffold|no harness|without harness|விளிம்பு|உயர|சாரம்|கிரேன்|மின்சார|திறந்த குழி|saaram|uyaram|current kambi/i],
]

const HAZARD_REGISTERS = new Set(['observation', 'unsafe_act', 'unsafe_condition', 'near_miss', 'incident', 'ncr', 'permit', 'security_incident', 'corrective_action', 'capa'])

function guessPriority(text, type = 'observation') {
  if (!HAZARD_REGISTERS.has(type)) return 'Medium'
  for (const [priority, pattern] of PRIORITY_WORDS) if (pattern.test(text)) return priority
  return 'Medium'
}

// A severity or risk the person chose (Low … Critical) sets the draft's priority, in place of a guess from the words.
const LEVELS = ['Low', 'Medium', 'High', 'Critical']
function priorityFromFields(type, meta, fallback) {
  const field = (registers[type]?.fields ?? []).find((item) => /severity|risk/i.test(item.label) && LEVELS.includes(meta?.[item.key]))
  return field ? meta[field.key] : fallback
}

function dueDateIn(text, today) {
  const lower = String(text).toLowerCase()
  if (/\btomorrow\b|நாளை|naalai|nalaiku/.test(lower)) return addDays(today, 1)
  const inDays = lower.match(/\bin (\d{1,2}) days?\b/)
  if (inDays) return addDays(today, Number(inDays[1]))
  const iso = lower.match(/\b(20\d\d-\d\d-\d\d)\b/)
  if (iso && !Number.isNaN(Date.parse(iso[1]))) return iso[1]
  return today
}

/** Fill a register's required fields from the message where it says them plainly. */
function fieldsFromText(type, text) {
  const meta = {}
  const lower = String(text).toLowerCase()
  for (const field of registers[type]?.fields ?? []) {
    if (field.type === 'select' && field.options) {
      const hit = field.options.slice().sort((a, b) => b.length - a.length).find((option) => new RegExp(`\\b${option.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower))
      if (hit) meta[field.key] = hit
    } else if (field.type === 'number') {
      const label = field.label.toLowerCase().split(/\s+/)[0]
      const match = lower.match(new RegExp(`(\\d{1,5})\\s*(?:${label}|people|persons|workers|attendees)`))
      if (match) meta[field.key] = Number(match[1])
    }
  }
  return meta
}

const missingFields = (type, draft) => (registers[type]?.fields ?? []).filter((field) => field.required && (draft.meta?.[field.key] === undefined || draft.meta[field.key] === ''))

function askFor(ctx, draft, field) {
  const { lang } = ctx
  const register = registers[draft.type]
  if (field === 'name') {
    const question = lang === 'ta'
      ? `${register.label}: என்ன நடந்தது அல்லது என்ன கண்டீர்கள், எங்கே? ஒரு வரி போதும்.`
      : lang === 'tanglish'
        ? `${register.label}: enna paatheenga, enga? Oru line podhum.`
        : ['observation', 'unsafe_act', 'unsafe_condition', 'near_miss', 'incident'].includes(draft.type)
          ? 'What did you see, and where? One line is enough, for example “Missing toe board at Level 18”.'
          : draft.type === 'permit' ? 'What is the work, and where? For example “Hot work — welding at Deck 4”.' : `What is the ${register.nameLabel?.toLowerCase() ?? 'title'}?`
    return { question }
  }
  const definition = (register.fields ?? []).find((item) => item.key === field)
  const label = definition?.label ?? field
  const lower = label.toLowerCase()
  const person = /presenter|owner|supervisor|approver|inspector|engineer|officer|person|manager|in-charge|incharge|requested by|raised by|reported by|conducted by|trainer|lead\b/.test(lower)
  const countable = /attendee|people|persons|workers|participants|count|quantity|qty|\bnos?\b|number of/.test(lower)
  const question = lang === 'ta' ? `${label} என்ன?` : lang === 'tanglish' ? `${label} enna?`
    : definition?.type === 'number' ? (countable ? `How many ${lower.replace(/^number of /, '')}?` : `What is the ${lower}? A number is enough.`)
      : definition?.type === 'select' ? `Which ${lower} is it?`
        : person ? `Who is the ${lower}?` : `What is the ${lower}?`
  return { question, ...(definition?.options ? { options: definition.options.slice(0, 8) } : {}) }
}

/** Start a draft from a request such as "Create an observation: edge protection missing at Block C level 3". */
export function startDraft(ctx, type, name, text) {
  if (ctx.canCreate && !ctx.canCreate(type)) {
    return reply(roleCannotCreate(ctx.roleLabel, labelOf(type), ctx.lang), { proposal: null, context: { intent: 'denied', type } })
  }
  const areas = areasIn(name || text)
  const draft = {
    type,
    name: name ? capital(name.replace(/[.\s]+$/, '').trim()).slice(0, 140) : '',
    location: areas.map((area) => area.label).join(' · ').slice(0, 120),
    priority: guessPriority(text, type),
    date: dueDateIn(text, ctx.today),
    description: `Raised from Biggie: ${String(text).trim().slice(0, 400)}`,
    meta: fieldsFromText(type, text),
  }
  draft.priority = priorityFromFields(type, draft.meta, draft.priority)
  if (type === 'permit') {
    const permitType = registers.permit.fields.find((field) => field.key === 'permitType')?.options?.find((option) => new RegExp(`\\b${option}\\b`, 'i').test(text))
    if (permitType) draft.meta.permitType = permitType
  }
  return nextDraftStep(ctx, draft, { named: Boolean(draft.name) })
}

/** Take the answer to the question Biggie asked last, then ask the next missing detail or show the draft. */
export function continueDraft(ctx, draft, answer) {
  const value = String(answer).trim()
  const next = { ...draft, meta: { ...(draft.meta ?? {}) } }
  if (draft.pending === 'name') {
    next.name = capital(value.replace(/[.\s]+$/, '')).slice(0, 140)
    next.description = `${draft.description} — ${value.slice(0, 300)}`.slice(0, 1000)
    if (!next.location) next.location = areasIn(value).map((area) => area.label).join(' · ').slice(0, 120)
    if (next.priority === 'Medium') next.priority = guessPriority(value, draft.type)
  } else if (draft.pending) {
    const definition = (registers[draft.type]?.fields ?? []).find((field) => field.key === draft.pending)
    if (definition?.type === 'select' && definition.options) {
      const index = Number(value) - 1
      const hit = definition.options.find((option) => option.toLowerCase() === value.toLowerCase())
        || (Number.isInteger(index) ? definition.options[index] : undefined) || definition.options.find((option) => value.toLowerCase().includes(option.toLowerCase()))
      if (!hit) {
        const asked = askFor(ctx, draft, draft.pending)
        return reply(ctx.lang === 'en' ? `Please pick one of the options. ${asked.question}` : asked.question, { ask: asked, context: { intent: 'draft', draft } })
      }
      next.meta[draft.pending] = hit
      next.priority = priorityFromFields(draft.type, next.meta, next.priority)
    } else if (definition?.type === 'number') {
      const number = Number(value.match(/\d+/)?.[0])
      if (!Number.isFinite(number)) {
        const asked = askFor(ctx, draft, draft.pending)
        return reply(ctx.lang === 'en' ? `Please give a number. ${asked.question}` : asked.question, { ask: asked, context: { intent: 'draft', draft } })
      }
      next.meta[draft.pending] = number
    } else {
      next.meta[draft.pending] = value.slice(0, 200)
    }
  }
  delete next.pending
  return nextDraftStep(ctx, next, { named: draft.pending === 'name' })
}

function nextDraftStep(ctx, draft, { named = false } = {}) {
  const register = registers[draft.type]
  if (!draft.name) {
    const asked = askFor(ctx, draft, 'name')
    return reply(asked.question, { ask: asked, context: { intent: 'draft', draft: { ...draft, pending: 'name' } } })
  }
  // A required field that is the title in other words ("Topic" on a toolbox talk) takes the title.
  for (const field of missingFields(draft.type, draft)) {
    if (field.type !== 'select' && field.type !== 'number' && (['topic', 'title', 'subject'].includes(field.key) || String(register.nameLabel ?? '').toLowerCase().includes(field.label.toLowerCase()))) {
      draft = { ...draft, meta: { ...(draft.meta ?? {}), [field.key]: draft.name } }
    }
  }
  const missing = missingFields(draft.type, draft)
  if (missing.length) {
    const asked = askFor(ctx, draft, missing[0].key)
    const intro = ctx.lang === 'en' && named ? `Got it: “${draft.name}”. ` : ''
    return reply(`${intro}${asked.question}`, { ask: asked, context: { intent: 'draft', draft: { ...draft, pending: missing[0].key } } })
  }
  const ownerField = (register.fields ?? []).find((field) => field.label.toLowerCase() === String(register.ownerLabel ?? '').toLowerCase() && typeof draft.meta?.[field.key] === 'string' && draft.meta[field.key].trim())
  const owner = ownerField ? draft.meta[ownerField.key].trim() : ctx.ownerName || ctx.roleLabel || 'Site team'
  const payload = {
    module: register.module, type: draft.type, name: draft.name, owner, status: register.initialStatus, date: draft.date,
    priority: draft.priority, description: draft.description, location: draft.location,
    ...(Object.keys(draft.meta ?? {}).length ? { meta: draft.meta } : {}),
  }
  const issues = validateRecord(payload)
  if (issues.length) {
    return reply(ctx.lang === 'en' ? `I could not prepare a valid ${lowerLabel(register.label)} draft: ${issues.join(' ')}` : issues.join(' '), { proposal: null, context: { intent: 'draft-failed', type: draft.type } })
  }
  const { lang, projectName } = ctx
  const intro = lang === 'ta'
    ? `${projectName}-க்கு ஒரு ${register.label} வரைவைத் தயார் செய்துள்ளேன். சரிபார்த்து உறுதிசெய்தால் மட்டுமே சேமிக்கப்படும்.`
    : lang === 'tanglish'
      ? `${projectName}-ku ${register.label} draft ready. Check panni confirm pannunga, apram dhaan save aagum.`
      : `I have prepared ${article(register.label)} ${lowerLabel(register.label)} draft for ${projectName}. Check it, then confirm to create it as a real record.`
  const lines = [
    `• Name: ${payload.name}`,
    payload.location ? `• Location: ${payload.location}` : '',
    `• Priority: ${payload.priority}`,
    `• ${register.ownerLabel}: ${payload.owner}`,
    `• ${register.dateLabel}: ${payload.date}`,
    ...Object.entries(payload.meta ?? {}).filter(([key]) => key !== ownerField?.key).map(([key, value]) => `• ${(register.fields ?? []).find((field) => field.key === key)?.label ?? key}: ${value}`),
    `• Reference: given when it is saved`,
  ].filter(Boolean)
  const content = paragraphs(intro, lines.join('\n'), 'Nothing is saved until you confirm. Required workflow checks are still enforced by the server.')
  return reply(content, {
    proposal: { kind: 'create_record', projectName, payload, label: `Create ${lowerLabel(register.label)} draft` },
    focusType: draft.type,
    steps: [{ kind: 'records', label: 'Prepared a draft record', detail: `${register.label}, not saved` }],
    suggestedActions: actions(navAction(draft.type)),
    context: { intent: 'draft-ready', type: draft.type },
  })
}

export function cancelDraft(ctx) {
  const content = ctx.lang === 'ta' ? 'சரி, வரைவு ரத்து செய்யப்பட்டது. எதுவும் சேமிக்கப்படவில்லை.' : ctx.lang === 'tanglish' ? 'Seri, draft cancel aayiduchu. Edhuvum save aagala.' : 'Cancelled. Nothing was saved.'
  return reply(content, { context: { intent: 'cancelled' } })
}

// ---------- Follow-ups and work lists ----------

/** The records an earlier answer named ("show me those"), in the order it gave them. */
/** Several records: the ones the last answer listed ("show me those"), or the ones the question names. */
export function codesAnswer(ctx, codes, { fromLast = true } = {}) {
  const { lang, today } = ctx
  const rows = (codes ?? []).map((code) => ctx.records.find((record) => record.code === code)).filter(Boolean)
  if (!rows.length) return null
  const shown = rows.slice(0, 12)
  const overdue = rows.filter((record) => isOverdue(record, today))
  const types = [...new Set(rows.map((record) => record.type))]
  const lead = !fromLast
    ? (lang === 'ta' ? `நீங்கள் குறிப்பிட்ட ${rows.length} பதிவுகள்:` : lang === 'tanglish' ? `Neenga sonna ${rows.length} records:` : `The ${plural(rows.length, 'record')} you named:`)
    : lang === 'ta'
      ? `முந்தைய பதிலில் உள்ள ${rows.length} பதிவுகள்:`
      : lang === 'tanglish' ? `Munnaadi sonna ${rows.length} records:` : `The ${plural(rows.length, 'record')} from my last answer:`
  const content = paragraphs(
    lead,
    shown.map((record) => recordLine(record)).join('\n'),
    rows.length > shown.length ? moreLine(rows.length - shown.length, lang, 'more') : '',
    overdue.length ? `${lang === 'en' ? 'Overdue' : 'Overdue'}: ${overdue.slice(0, 5).map((record) => record.code).join(', ')}${overdue.length > 5 ? ', …' : ''}.` : '',
  )
  return reply(content, {
    sources: pickSources(rows),
    focusType: types.length === 1 ? types[0] : null,
    steps: [{ kind: 'records', label: fromLast ? 'Listed the records from the last answer' : 'Found the records you named', detail: plural(rows.length, 'record') }],
    suggestedActions: actions(types.length === 1 ? navAction(types[0]) : null, promptAction('The first one', 'Tell me about the first one')),
    context: { intent: 'list', type: types.length === 1 ? types[0] : null, codes: rows.map((record) => record.code).slice(0, 25) },
  })
}

/** Everything the caller can see that is past its date and not finished, latest-overdue last. */
export function overdueAnswer(ctx) {
  const { lang, today } = ctx
  const rows = ctx.records.filter((record) => isOverdue(record, today)).sort((a, b) => String(a.date).localeCompare(String(b.date)))
  const byType = new Map()
  for (const record of rows) byType.set(record.type, (byType.get(record.type) ?? 0) + 1)
  const summary = [...byType.entries()].sort((a, b) => b[1] - a[1]).map(([type, count]) => `${count} ${recordWord(type, count)}`)
  const lead = !rows.length
    ? (lang === 'ta' ? 'நீங்கள் பார்க்கக்கூடிய பதிவுகளில் தாமதமானவை எதுவும் இல்லை.' : lang === 'tanglish' ? 'Neenga paakka mudiyura records-la late aanadhu edhuvum illa.' : 'Nothing you can see is past its date and still open.')
    : lang === 'ta' ? `${rows.length} பதிவுகள் தேதியைக் கடந்தும் முடிக்கப்படவில்லை: ${summary.join(', ')}.`
      : lang === 'tanglish' ? `${rows.length} records date thaandiyum mudiyala: ${summary.join(', ')}.`
        : `${plural(rows.length, 'record')} ${rows.length === 1 ? 'is' : 'are'} past ${rows.length === 1 ? 'its' : 'their'} date and not finished: ${joinList(summary)}.`
  const oldest = rows[0]
  const content = paragraphs(
    lead,
    rows.slice(0, 10).map((record) => `${recordLine(record, { details: 0 })} — ${lang === 'en' ? `due ${shortDate(record.date, today)}, ${plural(daysBetween(String(record.date).slice(0, 10), today), 'day')} late` : shortDate(record.date, today)}`).join('\n'),
    rows.length > 10 ? moreLine(rows.length - 10, lang, 'more') : '',
    oldest ? `${phrase('nextStep', lang)}: ${lang === 'en' ? `start with ${oldest.code}, the longest overdue.` : `${oldest.code}.`}` : '',
  )
  return reply(content, {
    sources: pickSources(rows),
    steps: [{ kind: 'records', label: 'Checked every record you can see against today’s date', detail: plural(rows.length, 'overdue record') }],
    suggestedActions: actions(promptAction('Today’s briefing', 'What should I do today?'), byType.size === 1 ? navAction([...byType.keys()][0]) : null),
    context: { intent: 'overdue', codes: rows.map((record) => record.code).slice(0, 25) },
  })
}

const VERB_WORDS = { close: 'close', approve: 'approve', verify: 'verify', assign: 'assign', check: 'check', request: 'submit', start: 'start', extend: 'extend', suspend: 'suspend', resume: 'resume', handback: 'hand back', cancel: 'cancel', reject: 'reject', investigate: 'investigate', implement: 'complete' }

/** Records whose next workflow step the caller's role can take ("What needs my approval?"). */
export function waitingForRoleAnswer(ctx, verb = null) {
  const { lang } = ctx
  if (!ctx.role) return null
  const pattern = verb ? new RegExp(verb === 'approve' ? 'approv' : verb === 'handback' ? 'hand' : verb.slice(0, 5), 'i') : null
  const rows = []
  for (const record of ctx.records) {
    const steps = nextStepsFor(record).filter((step) => step.roles.includes(ctx.role) && !/reject|send.?back|cancel|reopen/i.test(step.action) && (!pattern || pattern.test(`${step.action} ${step.label}`)))
    if (steps.length) rows.push({ record, step: steps[0] })
  }
  rows.sort((a, b) => String(a.record.date).localeCompare(String(b.record.date)))
  const what = verb ? (VERB_WORDS[verb] ?? verb) : 'act on'
  const lead = !rows.length
    ? (lang === 'en' ? `Nothing you can see is waiting for your role (${ctx.roleLabel}) to ${what}.` : lang === 'ta' ? `உங்கள் பணிநிலைக்காக (${ctx.roleLabel}) காத்திருக்கும் பதிவுகள் எதுவும் இல்லை.` : `Unga role-ku (${ctx.roleLabel}) wait panra records edhuvum illa.`)
    : (lang === 'en' ? `${plural(rows.length, 'record')} ${rows.length === 1 ? 'is' : 'are'} waiting for your role (${ctx.roleLabel}) to ${what}, oldest date first:` : lang === 'ta' ? `உங்கள் பணிநிலைக்காக (${ctx.roleLabel}) ${rows.length} பதிவுகள் காத்திருக்கின்றன:` : `Unga role-ku (${ctx.roleLabel}) ${rows.length} records wait pannudhu:`)
  const content = paragraphs(
    lead,
    rows.slice(0, 10).map(({ record, step }) => `• ${record.code} · ${record.name} — ${record.status}: ${step.label}`).join('\n'),
    rows.length > 10 ? moreLine(rows.length - 10, lang, 'more') : '',
    rows.length ? (lang === 'en' ? 'Open each record to do the step; I can’t sign or change records for you.' : '') : '',
  )
  return reply(content, {
    sources: pickSources(rows.map((item) => item.record)),
    steps: [{ kind: 'procedure', label: 'Checked the next workflow step of each record', detail: `For ${ctx.roleLabel}` }],
    suggestedActions: actions(rows[0] ? promptAction(`About ${rows[0].record.code}`, `Tell me about ${rows[0].record.code}`) : null, promptAction('Today’s briefing', 'What should I do today?')),
    context: { intent: 'waiting', codes: rows.map((item) => item.record.code).slice(0, 25) },
  })
}

/**
 * "Approve PTW-2026-196" or "Close OBS-2026-066": Biggie cannot change records, so it says who can take that step,
 * what the step needs, and whether it is the next step for the record at all.
 */
export function actionOnRecordAnswer(ctx, record, verb) {
  const { lang } = ctx
  const register = registers[record.type]
  const process = processFor(record.type)
  // Past its valid-until date a permit cannot be started, resumed or extended any more.
  const expired = pastValidity(record, ctx.today)
  const available = nextStepsFor(record).filter((step) => !expired || !/activate|resume|extend/i.test(step.action))
  const usable = available.filter((step) => !/reject|send.?back|cancel|reopen/i.test(step.action))
  const matching = verb ? stepsForVerb(process, verb).filter((step) => available.includes(step)) : usable.slice(0, 1)
  const what = verb ? (VERB_WORDS[verb] ?? verb) : 'sign or change'
  const legacy = record.type === 'permit' && CANONICAL_PERMIT[record.status]
    ? (lang === 'en' ? ` (“${record.status}” is the older name for ${CANONICAL_PERMIT[record.status]})` : ` (${record.status} = ${CANONICAL_PERMIT[record.status]})`)
    : ''
  const cannot = lang === 'ta'
    ? `நான் பதிவுகளை மாற்றவோ கையொப்பமிடவோ முடியாது; அதை SENTRAVA-வில் ஒருவர் செய்ய வேண்டும்.`
    : lang === 'tanglish' ? `Naan records-a maatha illa sign panna mudiyaadhu; adha SENTRAVA-la oru person dhaan pannanum.` : `I can’t ${what} records myself — a person has to do that in SENTRAVA.`
  let body
  if (matching.length) {
    const step = matching[0]
    const mayDo = ctx.role ? step.roles.includes(ctx.role) : null
    body = paragraphs(
      lang === 'en' ? `${record.code} is ${record.status}${legacy}. The step “${step.label}” is done by ${joinList(step.who, 'or')}.` : `${record.code}: ${record.status}${legacy}. “${step.label}” — ${joinList(step.who, 'or')}.`,
      step.requires.length ? `${phrase('needs', lang)}: ${joinList(step.requires)}.` : '',
      step.confirm.length ? `${phrase('confirms', lang)}: ${step.confirm.map(sentence).join(' ')}` : '',
      step.independent ?? '',
      mayDo === true ? (lang === 'en' ? `Your role (${ctx.roleLabel}) can do this: open ${record.code} and use “${step.label}”.` : `${ctx.roleLabel}: ✓`) : mayDo === false ? (lang === 'en' ? `Your role (${ctx.roleLabel}) cannot do this step.` : roleCannotDo(ctx, lang)) : '',
    )
  } else {
    const next = usable.slice(0, 2)
    body = lang === 'en'
      ? expired ? `${record.code} is ${record.status}${legacy}, but its valid-until date (${shortDate(record.date, ctx.today)}) has passed. ${pastPermitAdvice(record, 'en')}`
        : !verb ? `${record.code} is ${record.status}${legacy}; its workflow has no further step to take.` : `${record.code} is ${record.status}${legacy}, so “${what}” is not its next step.${next.length ? ` Next: ${next.map((step) => `${step.label} (${joinList(step.who, 'or')})`).join('; ')}.` : ''}`
      : `${record.code}: ${record.status}.${next.length ? ` ${phrase('nextStep', lang)}: ${next.map((step) => `${step.label} (${joinList(step.who, 'or')})`).join('; ')}.` : ''}`
  }
  return reply(paragraphs(cannot, body, record.type === 'permit' ? safetyLine(lang) : ''), {
    sources: pickSources([record]),
    focusType: record.type,
    references: [{ kind: 'procedure', title: `${register.label} workflow`, note: SOURCE_SENTRAVA }],
    steps: [{ kind: 'records', label: 'Found the record', detail: `${record.code} — ${record.status}` }, { kind: 'procedure', label: 'Read its workflow', detail: matching[0]?.label ?? 'Next steps' }],
    suggestedActions: actions(navAction(record.type)),
    context: { intent: 'record', type: record.type, codes: [record.code] },
  })
}

const roleCannotDo = (ctx, lang) => (lang === 'ta' ? `உங்கள் பணிநிலை (${ctx.roleLabel}) இந்தப் படியைச் செய்ய முடியாது.` : `Unga role (${ctx.roleLabel}) indha step panna mudiyaadhu.`)

export function thanksAnswer(ctx) {
  const content = ctx.lang === 'ta' ? 'மகிழ்ச்சி. வேறு ஏதாவது வேண்டுமானால் கேளுங்கள்.' : ctx.lang === 'tanglish' ? 'Santhosham. Vera edhavadhu venum-na kelunga.' : 'You’re welcome.'
  return reply(content, { suggestedActions: actions(promptAction('Today’s briefing', 'What should I do today?')), context: { intent: 'thanks' } })
}
