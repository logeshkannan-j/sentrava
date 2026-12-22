// Biggie's briefing: what needs attention today, riskiest first, with the reason for each item.
// Built only from the records and dashboard the route already loaded for the caller's role, so a role that
// cannot see a register never gets an item, a figure or a suggested question from it.
import { registers } from './registers.mjs'
import { siteDay } from './site-time.mjs'
import { addDays, daysBetween, isFinished, isOverdue, labelOf, monthLabel, navKeyFor, pageType, plural, recordWord, shortDate } from './biggie-records.mjs'

const PRIORITY = { Critical: 40, High: 30, Medium: 20, Low: 10 }
const TONE_BASE = { critical: 300, warning: 200, info: 100, success: 0 }
export const LIVE_PERMIT = ['Approved', 'Active', 'Expiring']
export const WAITING_PERMIT = ['Submitted', 'Pending approval', 'Safety checked']
const FINDING_TYPES = ['observation', 'unsafe_act', 'unsafe_condition', 'near_miss']
const ACTION_TYPES = ['ncr', 'capa', 'corrective_action']
const INSPECTED_TYPES = ['equipment', 'scaffolding', 'tower_crane', 'hoist', 'lifting_tools', 'fire_extinguisher', 'fire_equipment', 'electrical_equipment', 'earthing', 'tpi', 'medical_fitness', 'calibration']
const SCHEDULED_TYPES = ['inspection', 'audit', 'toolbox_talk', 'induction', 'training', 'mock_drill', 'safety_committee']
export const isHighRisk = (record) => ['Critical', 'High'].includes(record.priority) || ['Critical', 'High'].includes(record.meta?.risk)
const riskOf = (record) => (isHighRisk(record) ? record.meta?.risk || record.priority : '')
const codesOf = (rows, today, withOwner) => `${rows.slice(0, 4).map((r) => `${r.code} (${shortDate(r.date, today)}${withOwner ? `, ${r.owner}` : ''})`).join(', ')}${rows.length > 4 ? ` +${rows.length - 4}` : ''}`
const dateLabelOf = (record) => registers[record.type]?.dateLabel?.toLowerCase() ?? 'due date'
// What to do with a permit still marked live after its valid-until date, by the permit workflow's rules: an approved
// permit that was never started can only be cancelled; one with work going on stops, is handed back and closed (an
// extension has to be signed before the end time, so it is no longer an option).
export const PAST_PERMIT_ADVICE = {
  en: { never: 'It was never started. Cancel it, and raise a new permit if the work is still needed.', live: 'Work must stop. Hand it back and close it, and raise a new permit if the work is still needed.' },
  ta: { never: 'இது தொடங்கப்படவில்லை. இதை ரத்து செய்து, வேலை இன்னும் தேவைப்பட்டால் புதிய அனுமதியை எழுப்புங்கள்.', live: 'வேலையை நிறுத்த வேண்டும். அனுமதியைத் திருப்பி ஒப்படைத்து மூடுங்கள்; வேலை இன்னும் தேவைப்பட்டால் புதிய அனுமதியை எழுப்புங்கள்.' },
  tanglish: { never: 'Idhu start aagala. Cancel panni, velai innum venumna pudhu permit raise pannunga.', live: 'Velaiya niruthanum. Permit-a hand back panni close pannunga; velai innum venumna pudhu permit raise pannunga.' },
}
/** A permit still Approved, Active or Expiring after its valid-until date. */
export const pastValidity = (record, today) => record.type === 'permit' && LIVE_PERMIT.includes(record.status) && Boolean(record.date) && String(record.date).slice(0, 10) < today
export const pastPermitAdvice = (record, lang = 'en') => (PAST_PERMIT_ADVICE[lang] ?? PAST_PERMIT_ADVICE.en)[record.status === 'Approved' ? 'never' : 'live']
const stockNote = (record) => (record.meta?.quantity !== undefined && record.meta?.minStock !== undefined ? ` (${record.meta.quantity} / ${record.meta.minStock})` : '')

// What each item says, in each language. Record codes, names, statuses and dates are kept exactly as stored.
const TEXT = {
  en: {
    permitPast: (r, d) => [`${r.code} · ${r.name} is past its valid-until date (${shortDate(r.date, d)}) and still ${r.status}`, pastPermitAdvice(r, 'en')],
    permitToday: (r) => [`${r.code} · ${r.name} expires today`, 'Hand it back and close it when the work ends, or extend it before it runs out.'],
    permitExpiring: (r, d) => [`${r.code} · ${r.name} is expiring (valid until ${shortDate(r.date, d)})`, 'Plan the hand-back and closure, or an extension, before it runs out.'],
    permitWaiting: (r, d) => [`${r.code} · ${r.name} is waiting for approval (${r.status})`, `${riskOf(r) ? `${riskOf(r)} risk. ` : ''}Work cannot start until it is safety-checked and approved.${r.date && r.date < d ? ` Its date (${shortDate(r.date, d)}) has already passed, so re-plan or cancel it.` : ''}`],
    permitExpired: (r) => [`${r.code} · ${r.name} has expired but is not closed`, 'The permit receiver hands it back and the safety officer closes it after checking the area.'],
    permitSuspended: (r) => [`${r.code} · ${r.name} is suspended`, 'Work stays stopped until the conditions are rechecked and the issuer resumes it, or the permit is closed.'],
    incident: (r) => [`${r.code} · ${r.name} is ${r.status === 'Open' ? 'reported and not yet investigated' : `still ${r.status.toLowerCase()}`}`, r.status === 'Open' ? 'Start the investigation and make sure immediate controls are in place.' : 'Record the root cause and the corrective actions, then close it.'],
    findings: (type, rows, d) => [`${plural(rows.length, recordWord(type, 1), recordWord(type, 2))} past the due date`, `${codesOf(rows, d, true)}. Chase the owners to fix and verify them.`],
    actions: (type, rows, d) => [`${plural(rows.length, recordWord(type, 1), recordWord(type, 2))} past the target date`, `${codesOf(rows, d, false)}. Agree a new date or finish the action.`],
    unsafe: (r) => [`${r.code} · ${r.name} is tagged unsafe`, 'Keep it out of use until it is repaired and re-inspected.'],
    inspectionDue: (r, d) => [`${r.code} · ${r.name}: ${dateLabelOf(r).toLowerCase()} ${r.date < d ? `was due on ${shortDate(r.date, d)} and is not recorded as done` : 'is due today'}`, r.type === 'medical_fitness' ? 'Arrange the medical check before the person goes back on that work.' : 'Inspect it before use, or take it out of use until it is inspected.'],
    lowStock: (r) => [`${r.code} · ${r.name} is low on stock`, `Re-order it before the next shift runs short${stockNote(r)}.`],
    scheduled: (r, d) => [`${r.code} · ${r.name} is ${r.date < d ? `overdue (planned for ${shortDate(r.date, d)})` : 'planned for today'}`, r.date < d ? 'Hold it, or record it if it already took place.' : 'Hold it today and record it when done.'],
    environment: (r) => [`${r.code} · ${r.name} needs action`, 'Put the corrective action in place and record it.'],
    draftPast: (r, d) => [`${r.code} · ${r.name} is still a draft and its date (${shortDate(r.date, d)}) has passed`, 'Send it for safety check if the work is still planned, or cancel it.'],
    clear: (scope) => [`Nothing is overdue ${scope ? `in ${scope}` : 'in the records you can see'}`, 'Keep the registers up to date as work goes on.'],
    report: (month) => [`Follow up the ${month} monthly safety report`, 'Ask Biggie what to fix first next month.'],
    headline: (critical, warning, project) => (critical
      ? `${plural(critical, 'urgent item')} ${warning ? `and ${plural(warning, 'item')} to follow up ` : ''}at ${project}.`
      : warning ? `Nothing urgent at ${project}. ${plural(warning, 'item')} to follow up.` : `Nothing overdue at ${project} in the records you can see.`),
  },
  ta: {
    permitPast: (r, d) => [`${r.code} · ${r.name}: செல்லுபடி தேதி (${shortDate(r.date, d)}) முடிந்துவிட்டது, ஆனால் இன்னும் ${r.status} நிலையில் உள்ளது`, pastPermitAdvice(r, 'ta')],
    permitToday: (r) => [`${r.code} · ${r.name}: இன்று காலாவதியாகிறது`, 'வேலை முடிந்ததும் திருப்பி ஒப்படைத்து மூடுங்கள், அல்லது முடியும் முன் நீட்டியுங்கள்.'],
    permitExpiring: (r, d) => [`${r.code} · ${r.name}: விரைவில் காலாவதியாகிறது (${shortDate(r.date, d)} வரை செல்லும்)`, 'காலாவதியாகும் முன் ஒப்படைப்பு, மூடல் அல்லது நீட்டிப்பைத் திட்டமிடுங்கள்.'],
    permitWaiting: (r, d) => [`${r.code} · ${r.name}: ஒப்புதலுக்காகக் காத்திருக்கிறது (${r.status})`, `${riskOf(r) ? `${riskOf(r)} ஆபத்து. ` : ''}பாதுகாப்புச் சரிபார்ப்பும் ஒப்புதலும் கிடைக்கும் வரை வேலை தொடங்கக் கூடாது.${r.date && r.date < d ? ` அதன் தேதி (${shortDate(r.date, d)}) ஏற்கனவே கடந்துவிட்டது; மீண்டும் திட்டமிடுங்கள் அல்லது ரத்து செய்யுங்கள்.` : ''}`],
    permitExpired: (r) => [`${r.code} · ${r.name}: காலாவதியாகிவிட்டது, ஆனால் மூடப்படவில்லை`, 'அனுமதி பெற்றவர் திருப்பி ஒப்படைக்க வேண்டும்; பாதுகாப்பு அலுவலர் இடத்தைச் சரிபார்த்து மூட வேண்டும்.'],
    permitSuspended: (r) => [`${r.code} · ${r.name}: நிறுத்தி வைக்கப்பட்டுள்ளது`, 'நிலைமைகள் மீண்டும் சரிபார்க்கப்பட்டு வழங்குபவர் மீண்டும் தொடங்கும் வரை, அல்லது அனுமதி மூடப்படும் வரை வேலை நிறுத்தத்திலேயே இருக்கும்.'],
    incident: (r) => [`${r.code} · ${r.name}: ${r.status === 'Open' ? 'புகார் செய்யப்பட்டது, இன்னும் விசாரிக்கப்படவில்லை' : `இன்னும் ${r.status} நிலையில் உள்ளது`}`, r.status === 'Open' ? 'விசாரணையைத் தொடங்கி, உடனடி கட்டுப்பாடுகள் உள்ளனவா என உறுதிசெய்யுங்கள்.' : 'மூல காரணத்தையும் திருத்த நடவடிக்கைகளையும் பதிவு செய்து, பிறகு மூடுங்கள்.'],
    findings: (type, rows, d) => [`${rows.length} ${labelOf(type)} பதிவுகள் உரிய தேதியைக் கடந்துவிட்டன`, `${codesOf(rows, d, true)}. உரிமையாளர்களிடம் சரிசெய்து சரிபார்க்கச் சொல்லுங்கள்.`],
    actions: (type, rows, d) => [`${rows.length} ${labelOf(type)} பதிவுகள் இலக்கு தேதியைக் கடந்துவிட்டன`, `${codesOf(rows, d, false)}. புதிய தேதியை ஒப்புக்கொள்ளுங்கள் அல்லது நடவடிக்கையை முடியுங்கள்.`],
    unsafe: (r) => [`${r.code} · ${r.name}: பாதுகாப்பற்றது எனக் குறிக்கப்பட்டுள்ளது`, 'சரிசெய்து மீண்டும் ஆய்வு செய்யும் வரை பயன்படுத்த வேண்டாம்.'],
    inspectionDue: (r, d) => [`${r.code} · ${r.name}: ${registers[r.type]?.dateLabel ?? 'due date'} ${r.date < d ? `${shortDate(r.date, d)} அன்று கடந்துவிட்டது` : 'இன்று'}`, r.type === 'medical_fitness' ? 'அந்த வேலைக்குத் திரும்பும் முன் மருத்துவப் பரிசோதனைக்கு ஏற்பாடு செய்யுங்கள்.' : 'பயன்படுத்தும் முன் ஆய்வு செய்யுங்கள், அல்லது ஆய்வு முடியும் வரை பயன்பாட்டிலிருந்து நீக்குங்கள்.'],
    lowStock: (r) => [`${r.code} · ${r.name}: இருப்பு குறைவாக உள்ளது`, `அடுத்த ஷிஃப்டுக்கு முன் மீண்டும் ஆர்டர் செய்யுங்கள்${stockNote(r)}.`],
    scheduled: (r, d) => [`${r.code} · ${r.name}: ${r.date < d ? `தாமதம் (${shortDate(r.date, d)} அன்று திட்டமிடப்பட்டது)` : 'இன்று திட்டமிடப்பட்டுள்ளது'}`, r.date < d ? 'நடத்துங்கள், அல்லது ஏற்கனவே நடந்திருந்தால் பதிவு செய்யுங்கள்.' : 'இன்று நடத்தி, முடிந்ததும் பதிவு செய்யுங்கள்.'],
    environment: (r) => [`${r.code} · ${r.name}: நடவடிக்கை தேவை`, 'திருத்த நடவடிக்கையை எடுத்துப் பதிவு செய்யுங்கள்.'],
    draftPast: (r, d) => [`${r.code} · ${r.name}: இன்னும் வரைவு நிலையில் உள்ளது, அதன் தேதி (${shortDate(r.date, d)}) கடந்துவிட்டது`, 'வேலை இன்னும் திட்டத்தில் இருந்தால் பாதுகாப்புச் சரிபார்ப்புக்கு அனுப்புங்கள், இல்லையெனில் ரத்து செய்யுங்கள்.'],
    clear: (scope) => [`${scope ? `${scope} பதிவேட்டில்` : 'நீங்கள் பார்க்கக்கூடிய பதிவுகளில்'} தாமதமானது எதுவும் இல்லை`, 'வேலை நடக்கும்போது பதிவேடுகளைப் புதுப்பித்து வையுங்கள்.'],
    report: (month) => [`${month} மாதாந்திர பாதுகாப்பு அறிக்கையைப் பின்தொடருங்கள்`, 'அடுத்த மாதம் முதலில் எதைச் சரிசெய்ய வேண்டும் என்று Biggie-இடம் கேளுங்கள்.'],
    headline: (critical, warning, project) => (critical
      ? `${project}: ${critical} அவசர விஷயங்கள்${warning ? `, ${warning} பின்தொடர வேண்டியவை` : ''}.`
      : warning ? `${project}: அவசரம் எதுவும் இல்லை. ${warning} பின்தொடர வேண்டியவை.` : `${project}: நீங்கள் பார்க்கக்கூடிய பதிவுகளில் தாமதமானது எதுவும் இல்லை.`),
  },
  tanglish: {
    permitPast: (r, d) => [`${r.code} · ${r.name}: valid date (${shortDate(r.date, d)}) mudinjiduchu, aana innum ${r.status}-la irukku`, pastPermitAdvice(r, 'tanglish')],
    permitToday: (r) => [`${r.code} · ${r.name}: inniki expire aagudhu`, 'Velai mudinjadhum hand back panni close pannunga, illa mudiyuradhukku munnaadi extend pannunga.'],
    permitExpiring: (r, d) => [`${r.code} · ${r.name}: seekiram expire aagudhu (${shortDate(r.date, d)} varaikkum valid)`, 'Expire aaguradhukku munnaadi hand-back, close illa extension plan pannunga.'],
    permitWaiting: (r, d) => [`${r.code} · ${r.name}: approval-kaga wait pannudhu (${r.status})`, `${riskOf(r) ? `${riskOf(r)} risk. ` : ''}Safety check-um approval-um varra varaikkum velai start panna koodadhu.${r.date && r.date < d ? ` Idhoda date (${shortDate(r.date, d)}) already poyiduchu, re-plan pannunga illa cancel pannunga.` : ''}`],
    permitExpired: (r) => [`${r.code} · ${r.name}: expire aayiduchu, aana close aagala`, 'Permit receiver hand back pannanum; safety officer area-va check panni close pannanum.'],
    permitSuspended: (r) => [`${r.code} · ${r.name}: suspend panni irukku`, 'Conditions recheck panni issuer resume pannura varaikkum, illa permit close aagura varaikkum velai stop-la dhaan irukkanum.'],
    incident: (r) => [`${r.code} · ${r.name}: ${r.status === 'Open' ? 'report aayiduchu, innum investigate pannala' : `innum ${r.status}-la irukku`}`, r.status === 'Open' ? 'Investigation start pannunga, immediate controls irukkannu confirm pannunga.' : 'Root cause-um corrective actions-um record panni close pannunga.'],
    findings: (type, rows, d) => [`${rows.length} ${labelOf(type)} records due date thaandiduchu`, `${codesOf(rows, d, true)}. Owners kitta fix panni verify panna sollunga.`],
    actions: (type, rows, d) => [`${rows.length} ${labelOf(type)} records target date thaandiduchu`, `${codesOf(rows, d, false)}. Pudhu date fix pannunga illa action-a mudinga.`],
    unsafe: (r) => [`${r.code} · ${r.name}: unsafe-nu tag panni irukku`, 'Repair panni re-inspect pannura varaikkum use panna vendaam.'],
    inspectionDue: (r, d) => [`${r.code} · ${r.name}: ${registers[r.type]?.dateLabel ?? 'due date'} ${r.date < d ? `${shortDate(r.date, d)} anniki thaandiduchu` : 'inniki'}`, r.type === 'medical_fitness' ? 'Andha velaikku thirumba poradhukku munnaadi medical check arrange pannunga.' : 'Use panradhukku munnaadi inspect pannunga, illa inspect aagura varaikkum use-la irundhu edunga.'],
    lowStock: (r) => [`${r.code} · ${r.name}: stock kammiya irukku`, `Adutha shift-ku munnaadi re-order pannunga${stockNote(r)}.`],
    scheduled: (r, d) => [`${r.code} · ${r.name}: ${r.date < d ? `late aayiduchu (${shortDate(r.date, d)} plan pannadhu)` : 'inniki plan pannirukku'}`, r.date < d ? 'Nadathunga, illa already nadandhirundha record pannunga.' : 'Inniki nadathi, mudinjadhum record pannunga.'],
    environment: (r) => [`${r.code} · ${r.name}: action venum`, 'Corrective action eduthu record pannunga.'],
    draftPast: (r, d) => [`${r.code} · ${r.name}: innum draft-la irukku, date (${shortDate(r.date, d)}) poyiduchu`, 'Velai innum plan-la irundha safety check-ku anuppunga, illana cancel pannunga.'],
    clear: (scope) => [`${scope ? `${scope} register-la` : 'Neenga paakka mudiyura records-la'} overdue edhuvum illa`, 'Velai nadakkum bodhu registers-a update pannunga.'],
    report: (month) => [`${month} monthly safety report-a follow up pannunga`, 'Adutha maasam mudhalla edha fix pannanum-nu Biggie kitta kelunga.'],
    headline: (critical, warning, project) => (critical
      ? `${project}: ${critical} urgent items${warning ? `, ${warning} follow up panna vendiyadhu` : ''}.`
      : warning ? `${project}: urgent edhuvum illa. ${warning} follow up panna vendiyadhu.` : `${project}: neenga paakka mudiyura records-la overdue edhuvum illa.`),
  },
}

/**
 * Build the briefing for one project.
 * @returns {{ generatedAt, projectName, headline, items, questions, detailed, total, sources }}
 *   items: at most `limit` (6), riskiest first: { tone, title, detail, action? }
 */
export function buildBriefing({ records = [], dashboard = null, projectName = 'the selected project', now = new Date(), page = null, canView = null, ownerName = '', limit = 6, lang = 'en' } = {}) {
  const today = siteDay(now)
  const visible = (type) => (canView ? canView(type) : true)
  const rows = records.filter((record) => visible(record.type))
  const t = TEXT[lang] ?? TEXT.en
  const items = []
  const add = (tone, kind, [title, detail], { type, related = [], bonus = 0, action = null }) => {
    const priority = Math.max(0, ...related.map((item) => PRIORITY[item.priority] ?? 15))
    const late = Math.max(0, ...related.map((item) => (item.date && item.date < today ? Math.min(20, daysBetween(item.date, today)) : 0)))
    const mine = ownerName && related.some((item) => item.owner === ownerName) ? 15 : 0
    const nav = type ? navKeyFor(type) : null
    items.push({
      tone, kind, title, detail, type, codes: related.map((item) => item.code), records: related,
      action: action ?? (nav ? { label: `Open ${labelOf(type)}`, action: 'navigate', target: nav } : undefined),
      score: TONE_BASE[tone] + priority + late + mine + bonus,
    })
  }
  const one = (tone, kind, record, bonus = 0) => add(tone, kind, t[kind](record, today), { type: record.type, related: [record], bonus })

  for (const record of rows) {
    if (record.type === 'permit') {
      if (LIVE_PERMIT.includes(record.status) && record.date && record.date < today) one('critical', 'permitPast', record, 20)
      else if (LIVE_PERMIT.includes(record.status) && record.date === today) one(isHighRisk(record) ? 'critical' : 'warning', 'permitToday', record)
      else if (record.status === 'Expiring') one('warning', 'permitExpiring', record)
      else if (WAITING_PERMIT.includes(record.status)) one(isHighRisk(record) ? 'critical' : 'warning', 'permitWaiting', record, -10)
      else if (record.status === 'Expired') one('warning', 'permitExpired', record)
      else if (record.status === 'Suspended') one('warning', 'permitSuspended', record)
      else if (record.status === 'Draft' && record.date && record.date < today) one('info', 'draftPast', record)
    } else if (record.type === 'incident' && !isFinished(record)) {
      one(isHighRisk(record) ? 'critical' : 'warning', 'incident', record, -5)
    } else if (/tagged unsafe/i.test(record.status)) {
      one('critical', 'unsafe', record, -15)
    } else if (INSPECTED_TYPES.includes(record.type) && record.date && record.date <= today && !isFinished(record)) {
      one(record.date < today ? 'warning' : 'info', 'inspectionDue', record)
    } else if (record.type === 'ppe' && (/low stock/i.test(record.status) || (Number.isFinite(Number(record.meta?.quantity)) && Number.isFinite(Number(record.meta?.minStock)) && record.meta?.minStock !== '' && Number(record.meta.quantity) < Number(record.meta.minStock)))) {
      one('warning', 'lowStock', record, -20)
    } else if (record.type === 'environment' && /action required/i.test(record.status)) {
      one('warning', 'environment', record, -25)
    } else if (SCHEDULED_TYPES.includes(record.type) && record.date && record.date <= today && /^(scheduled|planned|due inspection|in progress)$/i.test(record.status)) {
      one(record.date < today ? 'warning' : 'info', 'scheduled', record, -30)
    }
  }
  // Findings and actions are grouped per register, so ten overdue observations are one line, not ten.
  for (const type of [...FINDING_TYPES, ...ACTION_TYPES]) {
    if (!visible(type)) continue
    const overdue = rows.filter((record) => record.type === type && isOverdue(record, today)).sort((a, b) => a.date.localeCompare(b.date))
    if (!overdue.length) continue
    const urgent = overdue.some(isHighRisk)
    const kind = FINDING_TYPES.includes(type) ? 'findings' : 'actions'
    add(urgent ? 'critical' : 'warning', kind, t[kind](type, overdue, today), {
      type, related: overdue, bonus: urgent ? -20 : 0,
      action: { label: `Show overdue ${recordWord(type, 2)}`, action: 'prompt', prompt: `Show overdue ${recordWord(type, 2)}` },
    })
  }

  const focus = pageType(page)
  let list = items
  if (focus) list = items.filter((item) => item.type === focus || (focus === 'observation' && FINDING_TYPES.includes(item.type)) || (focus === 'ncr' && ACTION_TYPES.includes(item.type)))
  list.sort((a, b) => b.score - a.score || String(a.codes[0] ?? '').localeCompare(String(b.codes[0] ?? '')))
  const report = dashboard?.monthlyReport ?? null
  if (!list.length) {
    const scope = focus && visible(focus) ? labelOf(focus) : ''
    const [title, detail] = t.clear(scope)
    list = [{ tone: 'success', kind: 'clear', title, detail, type: focus, codes: [], records: [], score: 0 }]
    if (report && !focus) {
      const [reportTitle, reportDetail] = t.report(monthLabel(report.month, lang === 'ta' ? 'ta' : 'en'))
      list.push({ tone: 'info', kind: 'report', title: reportTitle, detail: reportDetail, type: null, codes: [], records: [], score: 0, action: { label: 'Open monthly report', action: 'navigate', target: 'monthly-report' } })
    }
  }
  const top = list.slice(0, limit)
  const critical = top.filter((item) => item.tone === 'critical').length
  const warning = top.filter((item) => item.tone === 'warning').length
  return {
    generatedAt: new Date(now).toISOString(),
    projectName,
    headline: t.headline(critical, warning, projectName),
    items: top.map(({ tone, title, detail, action }) => ({ tone, title, detail, ...(action ? { action } : {}) })),
    detailed: top,
    total: list.length,
    questions: suggestedQuestions({ rows, items, dashboard, visible, focus, today }),
    sources: top.flatMap((item) => item.records).slice(0, 6),
  }
}

/** Four questions that make sense for this data and this role, most useful first. */
function suggestedQuestions({ rows, items, dashboard, visible, focus, today }) {
  const out = []
  const push = (question, ok = true) => { if (ok && !out.includes(question)) out.push(question) }
  const open = (type) => rows.filter((record) => record.type === type && !isFinished(record))
  const permits = rows.filter((record) => record.type === 'permit')
  const liveTypes = [...new Set(permits.filter((record) => [...LIVE_PERMIT, ...WAITING_PERMIT].includes(record.status)).map((record) => record.meta?.permitType || permitTypeFromName(record.name)).filter(Boolean))]
  const about = (type) => !focus || focus === type || (focus === 'observation' && FINDING_TYPES.includes(type))

  if (about('permit')) push('Which permits are waiting for approval?', permits.some((record) => WAITING_PERMIT.includes(record.status)))
  if (about('observation')) push('Show overdue observations', items.some((item) => item.type === 'observation' && item.kind === 'findings'))
  if (about('observation')) push('Who has the most open observations?', open('observation').length >= 2)
  if (about('incident')) push('Show open incidents', open('incident').length > 0)
  if (about('ncr')) push('How do I close an NCR?', open('ncr').length > 0)
  if (about('permit')) {
    const guidance = { 'Hot work': 'What should I check before hot work?', 'Confined space': 'What are the gas test limits for confined space entry?', Lifting: 'What should I check before a crane lift?', 'Work at height': 'What should I check before work at height?', Electrical: 'How do I isolate electrical equipment safely?', Excavation: 'What should I check before excavation?' }
    for (const type of liveTypes) if (guidance[type]) push(guidance[type])
    push('Who approves a permit?', permits.length > 0)
  }
  if (!focus && dashboard?.monthlyReport) push('Summarise this month’s safety report')
  if (!focus) push('What changed since yesterday?', rows.some((record) => siteDay(record.updatedAt ?? '') >= addDays(today, -1)))
  if (!focus) push('How is compliance worked out?', Boolean(dashboard?.stats) && visible('observation'))
  push('What PPE is needed for grinding?')
  push('How do I report a near miss?')
  return out.slice(0, 4)
}

function permitTypeFromName(name) {
  const text = String(name ?? '')
  if (/hot work|weld|cutting|grind/i.test(text)) return 'Hot work'
  if (/confined|sump|manhole|tank/i.test(text)) return 'Confined space'
  if (/lift|crane/i.test(text)) return 'Lifting'
  if (/height|scaffold|roof/i.test(text)) return 'Work at height'
  if (/electric|isolation/i.test(text)) return 'Electrical'
  if (/excavat|trench/i.test(text)) return 'Excavation'
  return ''
}
