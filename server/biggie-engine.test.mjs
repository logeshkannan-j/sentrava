// Biggie's built-in engine against the seeded sample project: every kind of question, follow-ups, drafts that ask
// one thing at a time, the briefing, and role rules. Nothing here calls a network.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedTypesForRole, canCreateRecord, canViewType } from './access.mjs'
import { generateAiReply } from './ai.mjs'
import { buildBriefing } from './biggie-briefing.mjs'
import { builtinDownloadDocuments } from './download-catalogue.mjs'
import { createStore } from './store.mjs'
import { validateRecord } from './validation.mjs'

// The seeded records carry fixed dates in December 2026; answers are worked out for this morning.
const NOW = new Date('2026-12-22T09:00:00.000Z')
const PROJECT = 'PR-2026-001'
const SAFETY_LINE = 'The permit and your supervisor’s instructions come first.'
const store = createStore(':memory:', { seed: true })
after(() => store.close())
const allRecords = store.listRecords({ projectIds: [PROJECT], limit: 500 }).records
const dashboard = store.getDashboard([PROJECT])

/** What the chat route passes for one role: only that role's registers, and its view and create rules. */
function scopeFor(role, roleLabel) {
  const allowed = allowedTypesForRole(role)
  const records = allowed === '*' ? allRecords : allRecords.filter((record) => allowed.includes(record.type))
  return {
    records, dashboard, projectName: 'Metro Rail Depot', role, roleLabel, ownerName: roleLabel, now: NOW,
    canView: (type) => canViewType(role, type), canCreate: (type) => canCreateRecord(role, type),
  }
}
const manager = scopeFor('safety_manager', 'Safety Manager')
const gate = scopeFor('gate_operator', 'Gate Operator')

/** A conversation: each message sees the turns before it, as stored by the chat route. */
function chat(scope, ...messages) {
  const history = []
  return messages.map((message) => {
    const result = generateAiReply({ ...scope, message, history: [...history] })
    history.push({ role: 'user', content: message }, { role: 'assistant', content: result.content, meta: result.meta })
    return result
  })
}
const ask = (message, scope = manager) => chat(scope, message)[0]
const CODE = /\b(?:PTW|OBS|NCR|INC|SCF|INS|IND|JSA|RA|LFT|EQP|PPE)-\d{4}-\d+\b/

test('the briefing puts the riskiest items first, with the figures behind them and one next step', () => {
  const reply = ask('What should I do today?')
  assert.equal(reply.meta.engine, 'rules')
  assert.equal(reply.meta.context.intent, 'briefing')
  assert.match(reply.content, /^Here is the live position for Metro Rail Depot, riskiest first:/)
  assert.match(reply.content, /\n1\. PTW-2026-179 · Electrical isolation is past its valid-until date \(16 Dec\) and still Approved\. It was never started\. Cancel it/)
  assert.match(reply.content, /Figures: compliance 87\.1% \(target 95%\)/)
  assert.match(reply.content, /no live permits, 2 past the valid-until date and not closed, 1 waiting for approval/)
  assert.match(reply.content, /Next step: deal with PTW-2026-179 first\.$/)
  assert.equal(reply.meta.sources[0].code, 'PTW-2026-179')
  assert.ok(reply.meta.steps.some((step) => step.kind === 'calculation'))

  const tamil = ask('இன்றைய பாதுகாப்பு நிலை என்ன?')
  assert.equal(tamil.meta.language, 'ta')
  assert.match(tamil.content, /^Metro Rail Depot — இன்றைய நிலை/)
  assert.match(tamil.content, /PTW-2026-179/)
})

test('GET /api/ai/briefing content: at most six items, four questions, filtered by page and by role', () => {
  const briefing = buildBriefing({ ...manager, page: null })
  assert.ok(briefing.items.length > 0 && briefing.items.length <= 6)
  for (const item of briefing.items) {
    assert.ok(['critical', 'warning', 'info', 'success'].includes(item.tone))
    assert.ok(item.title && item.detail)
  }
  assert.equal(briefing.items[0].tone, 'critical')
  assert.match(briefing.headline, /urgent item/)
  assert.equal(briefing.questions.length, 4)
  assert.equal(briefing.generatedAt, NOW.toISOString())

  const permits = buildBriefing({ ...manager, page: 'permits' })
  assert.ok(permits.items.every((item) => /^PTW-/.test(item.title)))
  assert.ok(permits.questions.includes('Which permits are waiting for approval?'))

  // A gate operator sees no permits, findings or NCRs, so the briefing names none and suggests no questions about them.
  const gateBriefing = buildBriefing({ ...gate, page: null })
  assert.equal(gateBriefing.items.length, 1)
  assert.equal(gateBriefing.items[0].tone, 'success')
  assert.doesNotMatch(JSON.stringify(gateBriefing), CODE)
  assert.ok(!gateBriefing.questions.some((question) => /permit|observation|NCR|incident|compliance/i.test(question)))
})

test('counts, lists and follow-ups: "and last month?", "show me those", "the second one"', () => {
  const [count, those, second] = chat(manager, 'How many open observations are there?', 'show me those', 'the second one')
  assert.match(count.content, /^2 of 5 observations are open\./)
  assert.equal(count.meta.focusType, 'observation')
  assert.deepEqual(count.meta.context.codes, ['OBS-2026-066', 'OBS-2026-061'])
  assert.match(those.content, /^The 2 records from my last answer:/)
  assert.match(second.content, /^Observation · OBS-2026-061/)
  assert.match(second.content, /Status: In progress — overdue since 18 Dec/)

  const [, lastMonth] = chat(manager, 'How many open observations are there?', 'and last month?')
  assert.equal(lastMonth.meta.focusType, 'observation')
  assert.match(lastMonth.content, /Open, added last month/)

  // No seeded record was added last month, so there is nothing to pick from: say so rather than guess.
  const [, , pick] = chat(manager, 'How many open observations are there?', 'and last month?', 'the second one')
  assert.match(pick.content, /^My last answer had no list to pick from\./)

  const waiting = ask('Which permits are waiting for approval?')
  assert.match(waiting.content, /Waiting for approval \(1 of 5\)/)
  assert.match(waiting.content, /PTW-2026-196/)
  assert.match(waiting.content, /Next step: re-plan or cancel PTW-2026-196 — its valid-until date \(18 Dec\) passed before it was approved\./)

  const overdue = ask('Show overdue permits')
  assert.match(overdue.content, /Overdue \(3 of 5\)/)
  assert.doesNotMatch(overdue.content, /PTW-2026-201/, 'a draft is not overdue')

  // Both permits still marked live are past their valid-until date: the count must not call them live.
  const live = ask('How many permits are live?')
  assert.match(live.content, /^None of the 5 work permits is live within its dates: the 2 still marked live are past the valid-until date\./)
  const active = ask('Show active permits')
  assert.match(active.content, /Filter applied from your question: Live \(2 of 5\)\./)

  const ncr = ask('Show overdue NCRs')
  assert.match(ncr.content, /Overdue \(2 of 2\)/)
  assert.match(ncr.content, /NCR-2026-014/)
  assert.match(ncr.content, /NCR-2026-018/)

  const most = ask('Who has the most open observations?')
  assert.match(most.content, /^Civil Zone 2 and MEP Team 4 have the most open observations: 1 each\./)
})

test('a record by its reference, and what can or cannot be done to it', () => {
  const permit = ask('PTW-2026-179')
  assert.match(permit.content, /^Work Permit · PTW-2026-179/)
  assert.match(permit.content, /Status: Approved — its valid-until date \(16 Dec\) has passed/)
  assert.match(permit.content, /Next step: It was never started\. Cancel it/)
  assert.doesNotMatch(permit.content, /Work started/, 'a permit past its validity is never offered for starting')

  const close = ask('Close PTW-2026-179')
  assert.match(close.content, /^I can’t close records myself — a person has to do that in SANTRA\./)
  assert.doesNotMatch(close.content, /\b(?:closed|done)\b.*PTW-2026-179/i)
  assert.ok(close.content.endsWith(SAFETY_LINE))

  const missing = ask('OBS-2026-999')
  assert.equal(missing.content, 'No observation record with reference OBS-2026-999 exists in the records you can see. Nothing was made up.')

  const named = ask('Show me OBS-2026-066 and NCR-2026-014')
  assert.match(named.content, /^The 2 records you named:/)
})

test('safety guidance: the answer first, its source, and the safety line; aspect follow-ups', () => {
  const ppe = ask('What PPE is needed for grinding?')
  assert.match(ppe.content, /^PPE: Safety goggles, Face shield, Hand gloves, Ear protection/)
  assert.match(ppe.content, /Hot work permit/)
  assert.ok(ppe.content.endsWith(SAFETY_LINE))
  assert.ok(ppe.meta.references.some((reference) => reference.kind === 'guidance'))

  const [crane, cranePpe, stop] = chat(manager, 'What should I check before a crane lift?', 'what PPE?', 'when should we stop?')
  assert.match(crane.content, /Lifting Work Permit \(form CG-ORG-SFT-P-02-00\)/)
  assert.match(crane.content, /Weather is acceptable: no rain, no lightning, no other bad conditions\./)
  assert.match(cranePpe.content, /^PPE: Safety helmet/)
  assert.match(stop.content, /^Stop the work if:\n• It starts to rain, there is lightning or other bad conditions\./)

  const gasLimits = ask('What are the gas test limits for confined space entry?')
  assert.match(gasLimits.content, /oxygen 19\.5 % to 23\.5 %, flammable gas not above 10 % LEL, hydrogen sulphide not above 10 ppm, carbon monoxide not above 25 ppm/)

  const tanglish = ask('Scaffold-la enna check pannanum?')
  assert.equal(tanglish.meta.language, 'tanglish')
  assert.match(tanglish.content, /Permit-um unga supervisor sollradhum dhaan eppavum mudhalla\.$/)

  const forecast = ask('What is the weather tomorrow?')
  assert.match(forecast.content, /^I don’t have weather forecasts/)
})

test('workflow questions: who does a step, the steps in order, and what this role may do', () => {
  const [approve, closeIt] = chat(manager, 'Who approves a hot work permit?', 'who closes it?')
  assert.match(approve.content, /^The permit issuer \/ area in-charge does it \(“Approved and issued”\): Organization Admin, Project Admin or Safety Manager\./)
  assert.match(approve.content, /A different person from the requester and from the safety checker must approve it\./)
  assert.match(approve.content, /Hot Work Permit checklist: 12 items, 7 required\./)
  assert.match(approve.content, /Your role \(Safety Manager\) can do steps 1, 2 and 3\. On one permit, a step that needs a different person must be done by someone else\./)
  assert.match(closeIt.content, /^The safety officer \/ issuer does it \(“Permit closed”\)/)
  assert.match(closeIt.content, /Handed back \(Active, Suspended or Expired; status stays the same\)/)

  const tanglish = ask('Hot work permit yaar approve pannuvaanga?')
  assert.equal(tanglish.meta.language, 'tanglish')
  assert.equal(tanglish.meta.context.intent, 'process')
  assert.match(tanglish.content, /Hot Work Permit checklist varum: 12 items, adhula 7 kattaayam\./)
  const tamil = ask('ஹாட் வொர்க் அனுமதியை யார் அங்கீகரிப்பார்கள்?')
  assert.equal(tamil.meta.language, 'ta')
  assert.match(tamil.content, /^“Approved and issued” — Organization Admin, Project Admin or Safety Manager செய்யலாம்\./)

  const ncr = ask('How do I close an NCR?')
  assert.match(ncr.content, /^An NCR gets to “Close” in 4 steps:/)
  assert.equal(ncr.meta.references[0].kind, 'procedure')

  const extend = ask('How do I extend a permit?')
  assert.match(extend.content, /^“Validity extended” can be done when a work permit is Active:/)
})

test('"can we start …?" checks the permits and records for the place, then the checks, and stops on bad weather', () => {
  const excavation = ask('Can we start excavation near Block C tomorrow?')
  assert.equal(excavation.meta.context.intent, 'mixed')
  assert.match(excavation.content, /^Not until an excavation permit for Block C is approved and the checks below are done\./)
  assert.match(excavation.content, /No excavation permit for Block C is live or waiting for approval\./)
  assert.match(excavation.content, /Excavated material is dumped at least 2 m away from the edge\./)
  assert.ok(excavation.content.endsWith(SAFETY_LINE))

  const hotWork = ask('Can we start hot work at Deck 4 today?')
  assert.match(hotWork.content, /PTW-2026-201 · Hot work — welding at Deck 4 — still a Draft, and its date \(19 Dec\) has passed\./)
  assert.match(hotWork.content, /Next step: send PTW-2026-201 for safety check once its dates are re-planned/)

  const rain = ask('Can we lift in the rain?')
  assert.match(rain.content, /^No\. Stop the work if: It starts to rain, there is lightning or other bad conditions\./)
  assert.match(rain.content, /PTW-2026-184 · Crane lifting permit — Expiring, but its valid-until date \(16 Dec\) has passed\. Work must stop\./)

  // General guidance has no single limit for wind, so there is no flat "no".
  const wind = ask('Can we use the crane in strong wind?')
  assert.match(wind.content, /^Stop the work if: Wind is moving the load/)

  const tamil = ask('மழை பெய்தால் கிரேன் வேலை செய்யலாமா?')
  assert.equal(tamil.meta.language, 'ta')
  assert.match(tamil.content, /^இல்லை\. இப்படி இருந்தால் வேலையை நிறுத்துங்கள்: It starts to rain/)
  assert.match(tamil.content, /அனுமதிச் சீட்டும் உங்கள் மேற்பார்வையாளரின் அறிவுறுத்தல்களும் எப்போதும் முதன்மையானவை\.$/)

  const tanglish = ask('Mazhai la crane lift pannalaama?')
  assert.equal(tanglish.meta.language, 'tanglish')
  assert.match(tanglish.content, /^Illa\. Idhu irundha velaiya niruthunga: It starts to rain/)
})

test('figures are explained from the numbers behind them, and never invented', () => {
  const compliance = ask('How is compliance worked out?')
  assert.match(compliance.content, /^Compliance at Metro Rail Depot is 87\.1%: the average of the 10 monthly compliance scores/)
  assert.match(compliance.content, /871 ÷ 10 = 87\.1%\./)

  const ltifr = ask('What is LTIFR and how is it calculated?')
  assert.match(ltifr.content, /lost-time injuries × 1,000,000 ÷ man-hours worked/)
  assert.match(ltifr.content, /SANTRA does not hold a lost-time injury rate for this project, so I can explain the sum but not give your figure\./)
})

test('drafts ask one missing detail at a time and are only proposals', () => {
  const observation = ask('Create an observation: Edge protection missing at Block C level 3')
  const card = observation.meta.proposal
  assert.equal(card.kind, 'create_record')
  assert.equal(card.payload.type, 'observation')
  assert.equal(card.payload.module, 'Observations')
  assert.equal(card.payload.name, 'Edge protection missing at Block C level 3')
  assert.equal(card.payload.location, 'Block C · Level 3')
  assert.equal(card.payload.priority, 'High')
  assert.equal(card.payload.owner, 'Safety Manager')
  assert.equal('code' in card.payload, false, 'the server numbers the record when it is saved')
  assert.deepEqual(validateRecord(card.payload), [])
  assert.match(observation.content, /Nothing is saved until you confirm\./)

  const [start, named, severity] = chat(manager, 'Log a near miss at Gate 2', 'A worker slipped on wet ramp', 'High')
  assert.equal(start.meta.ask.question, 'What did you see, and where? One line is enough, for example “Missing toe board at Level 18”.')
  assert.equal(start.meta.proposal, undefined)
  assert.match(named.content, /^Got it: “A worker slipped on wet ramp”\. Which potential severity is it\?$/)
  assert.deepEqual(named.meta.ask.options, ['Low', 'Medium', 'High', 'Critical'])
  assert.equal(severity.meta.proposal.payload.type, 'near_miss')
  assert.equal(severity.meta.proposal.payload.location, 'Gate 2')
  assert.equal(severity.meta.proposal.payload.priority, 'High')
  assert.deepEqual(validateRecord(severity.meta.proposal.payload), [])

  const [, cancelled] = chat(manager, 'Log a near miss', 'cancel')
  assert.equal(cancelled.content, 'Cancelled. Nothing was saved.')
  assert.equal(cancelled.meta.proposal, undefined)

  const [talk, presenter, attendees] = chat(manager, 'Raise a toolbox talk on working at height', 'Ravi', '25')
  assert.match(talk.content, /Who is the presenter\?$/)
  assert.equal(presenter.content, 'How many attendees?')
  assert.equal(attendees.meta.proposal.payload.owner, 'Ravi')
  assert.equal(attendees.meta.proposal.payload.name, 'Working at height')
})

test('role rules: no figures or references from a register the role cannot see, no draft it cannot raise', () => {
  const observations = ask('How many open observations are there?', gate)
  assert.match(observations.content, /^Your role \(Gate Operator\) does not have access to the Observation register/)
  assert.deepEqual(observations.meta.sources, [])
  assert.doesNotMatch(observations.content, CODE)

  for (const message of ['Show permit status', 'PTW-2026-196', 'Show overdue NCRs']) {
    const reply = ask(message, gate)
    assert.doesNotMatch(reply.content, CODE, message)
    assert.deepEqual(reply.meta.sources, [], message)
  }
  const briefing = ask('What should I do today?', gate)
  assert.doesNotMatch(briefing.content, CODE)
  assert.doesNotMatch(briefing.content, /compliance/i)

  const draft = ask('Create an observation: Edge protection missing at Block C', gate)
  assert.equal(draft.meta.proposal, null)
  assert.match(draft.content, /cannot create Observation records/)

  // A quality manager sees NCRs but not observations, and cannot raise an observation.
  const quality = scopeFor('quality_manager', 'Quality Manager')
  const qualityBriefing = ask('What should I do today?', quality)
  assert.match(qualityBriefing.content, /NCR-2026-014/)
  assert.doesNotMatch(qualityBriefing.content, /OBS-|PTW-/)
  assert.equal(ask('Create an observation: loose cable at Block A', quality).meta.proposal, null)
})

test('greetings, thanks, errands and questions it cannot answer', () => {
  assert.equal(ask('Hi').meta.context.intent, 'greeting')
  assert.equal(ask('thanks').content, 'You’re welcome.')
  assert.match(ask('Can you book me a taxi?').content, /^I can’t do that\. I work only with SANTRA’s records and safety guidance/)
  const unknown = ask('What is the capital of France?')
  assert.match(unknown.content, /^I can't answer that from the records you can see or from the safety guidance I hold\./)
  assert.doesNotMatch(unknown.content, /Closest topics/)
  // Without a sign-in the person has no name: nothing is addressed to "Local admin".
  const local = scopeFor('org_admin', 'Organization Admin')
  assert.doesNotMatch(ask('Hi', { ...local, ownerName: 'Organization Admin', personName: '' }).content, /Local/)
})

test('a new question is not read as a follow-up; Tanglish "what now?"; bare words are not guessed', () => {
  // After a workflow answer, a "can we start …?" question that names its own work starts afresh.
  const [, start] = chat(manager, 'Who approves a hot work permit?', 'Can we start excavation near Block 1 tomorrow?')
  assert.equal(start.meta.context.intent, 'mixed')
  assert.match(start.content, /excavation permit for Block 1/)
  // …while a real follow-up still follows the last answer.
  const [, closes] = chat(manager, 'Who approves a hot work permit?', 'who closes it?')
  assert.equal(closes.meta.context.intent, 'process')
  for (const message of ['ippo enna pannanum?', 'inniku enna pannanum?', 'enna pannanum?']) {
    assert.equal(ask(message).meta.context.intent, 'briefing', message)
  }
  assert.equal(ask('hot work-ku enna pannanum?').meta.context.intent, 'guidance')
  // One bare word is not a safety question, and "ok" only acknowledges.
  const high = ask('High')
  assert.equal(high.meta.context.intent, 'unknown')
  assert.doesNotMatch(high.content, /Closest topics/)
  assert.equal(ask('ok').content, 'Okay. Ask me whenever you need anything else.')
})

test('uploaded Downloads documents: search by topic, answer from their text, hand over references and follow-ups', () => {
  const documents = [
    {
      id: 'doc-monthly-nov', projectId: PROJECT, sectionId: 'monthly', title: 'Monthly Safety Report November 2026',
      description: 'November monthly safety report', fileName: 'monthly-report-nov.txt', mimeType: 'text/plain', sizeBytes: 180,
      createdAt: '2026-12-01T00:00:00.000Z', textFormat: 'text', textNote: '',
      text: 'Monthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180\nOpen: 20\nTraining sessions: 14\nToolbox talks: 32',
    },
    {
      id: 'doc-monthly-oct', projectId: PROJECT, sectionId: 'monthly', title: 'October 2026 scan',
      description: 'Scanned monthly report', fileName: 'October_2026_scan.pdf', mimeType: 'application/pdf', sizeBytes: 12_000,
      createdAt: '2026-11-02T00:00:00.000Z', text: '', textFormat: 'pdf', textNote: 'This PDF has no readable text layer (it may be a scan or image).',
    },
    {
      id: 'doc-hot-work', projectId: PROJECT, sectionId: 'work-permits', title: 'Hot Work Permit Form',
      description: 'Blank hot work permit form', fileName: 'hot-work-permit.pdf', mimeType: 'application/pdf', sizeBytes: 52_000,
      createdAt: '2026-12-02T00:00:00.000Z', textFormat: 'pdf', textNote: '',
      text: 'HOT WORK PERMIT\nGas test before starting work.\nFire watch for 60 minutes after hot work.',
    },
    {
      id: 'doc-gondola', projectId: PROJECT, sectionId: 'checklists', title: 'Gondola daily checklist',
      description: 'Blank checklist for site use', fileName: 'Gondola_Checklist.pdf', mimeType: 'application/pdf', sizeBytes: 3000,
      createdAt: '2026-12-03T00:00:00.000Z', textFormat: 'pdf', textNote: '',
      text: 'Gondola daily checklist\nCheck the anchor points and tiebacks every day.',
    },
  ]
  const docsScope = { ...manager, documents }

  // Content questions are answered from the extracted text, with the uploaded document as the source.
  const totals = ask('What does the uploaded monthly report say about total observations and closed?', docsScope)
  assert.equal(totals.meta.context.intent, 'document')
  assert.match(totals.content, /^From the uploaded document "Monthly Safety Report November 2026" \(monthly-report-nov\.txt\):/)
  assert.match(totals.content, /Total observations: 200/)
  assert.match(totals.content, /Closed: 180/)
  assert.match(totals.content, /Open the document below to check the full page\.$/)
  assert.equal(totals.meta.references.length, 1)
  assert.deepEqual(totals.meta.references[0], {
    kind: 'document', title: 'Monthly Safety Report November 2026', note: 'Monthly Reporting · monthly-report-nov.txt',
    documentId: 'doc-monthly-nov', fileName: 'monthly-report-nov.txt', mimeType: 'text/plain', sectionId: 'monthly',
  })
  assert.equal(totals.meta.steps[0].kind, 'document')
  assert.ok(totals.meta.suggestedActions.some((action) => action.action === 'navigate' && action.target === 'downloads-monthly'))

  const summary = ask('Summarise the uploaded monthly report', docsScope)
  assert.match(summary.content, /^Here is what the uploaded document "Monthly Safety Report November 2026" \(monthly-report-nov\.txt\) contains:/)
  assert.match(summary.content, /Training sessions: 14/)
  assert.match(summary.content, /Toolbox talks: 32/)
  assert.equal(summary.meta.references[0].documentId, 'doc-monthly-nov')

  const detail = ask('What does the uploaded monthly report say about toolbox talks?', docsScope)
  assert.match(detail.content, /Toolbox talks: 32/)
  const notMentioned = ask('What does the uploaded monthly report say about crane lifts?', docsScope)
  assert.match(notMentioned.content, /could not find a mention of crane/)
  assert.match(notMentioned.content, /in its text/)
  assert.equal(notMentioned.meta.references[0].documentId, 'doc-monthly-nov')

  // "I need the monthly safety report" resolves by title/section/description, never needing the exact file name.
  const handover = ask('I need the monthly safety report', docsScope)
  assert.equal(handover.meta.context.intent, 'document')
  assert.equal(handover.meta.context.mode, 'handover')
  assert.equal(handover.meta.references.length, 1)
  assert.equal(handover.meta.references[0].documentId, 'doc-monthly-nov')
  assert.match(handover.content, /Monthly Safety Report November 2026 — monthly-report-nov\.txt \(Monthly Reporting · TXT · 180 B\)/)
  assert.match(handover.content, /Use Open to preview it, or Download to save a copy\./)

  // Search by section, description words and words inside the file, not just its name.
  const permit = ask('Send me the hot work permit', docsScope)
  assert.equal(permit.meta.context.mode, 'handover')
  assert.equal(permit.meta.references[0].documentId, 'doc-hot-work')
  const byContent = ask('I need a document about fire watch', docsScope)
  assert.equal(byContent.meta.references[0].documentId, 'doc-hot-work')
  const bySection = ask('Show me the uploaded checklists', docsScope)
  assert.deepEqual(bySection.meta.references.map((reference) => reference.documentId), ['doc-gondola'])
  assert.equal(bySection.meta.references[0].sectionId, 'checklists')

  // Nothing matching: say so, list what the project has, and point at the right Downloads section.
  const missing = ask('Send me the uploaded COSHH assessment', docsScope)
  assert.equal(missing.meta.context.intent, 'document')
  assert.match(missing.content, /I could not find an uploaded document matching that request in Hazardous Substances \(COSHH\) for this project\./)
  assert.deepEqual(missing.meta.references ?? [], [])
  assert.ok(missing.meta.suggestedActions.some((action) => action.action === 'navigate' && action.target === 'downloads-coshh'))

  // A scanned PDF has no text layer: Biggie says so instead of inventing content, and still returns the file.
  const scanned = ask('Summarise the October scan', docsScope)
  assert.equal(scanned.meta.references[0].documentId, 'doc-monthly-oct')
  assert.match(scanned.content, /could not read its text: This PDF has no readable text layer \(it may be a scan or image\)\./)
  assert.match(scanned.content, /You can still open or download the file below\./)
  assert.equal(scanned.meta.steps[0].label, 'Checked uploaded document')

  // Follow-ups: a detail inside the same report, "send me this document", and picking from a listed set.
  const [reportSummary, aboutTraining, wantedReport, sendThis] = chat(
    docsScope, 'Summarise the uploaded monthly report', 'What about training?', 'I need the monthly safety report', 'Send me this document',
  )
  assert.match(aboutTraining.content, /Training sessions: 14/)
  assert.equal(aboutTraining.meta.context.intent, 'document')
  assert.equal(sendThis.meta.references[0].documentId, wantedReport.meta.references[0].documentId)
  assert.equal(sendThis.meta.context.mode, 'handover')
  assert.ok(reportSummary.meta.references[0].documentId === 'doc-monthly-nov')

  const [listed, second, secondText, third] = chat(
    docsScope, 'Show me the uploaded documents', 'the second one', 'what does it say?', 'the third one',
  )
  assert.equal(listed.meta.context.mode, 'list')
  assert.deepEqual(listed.meta.references.map((reference) => reference.documentId), ['doc-monthly-nov', 'doc-monthly-oct', 'doc-hot-work', 'doc-gondola'])
  assert.equal(second.meta.references[0].documentId, 'doc-monthly-oct')
  assert.match(secondText.content, /could not read its text/)
  assert.equal(secondText.meta.references[0].documentId, 'doc-monthly-oct')
  assert.equal(third.meta.references[0].documentId, 'doc-hot-work')

  // A record reference or a safety-guidance question after an uploaded-document answer is not read as document text.
  const [wantedAgain, record] = chat(docsScope, 'I need the monthly safety report', 'Show me PTW-2026-179')
  assert.ok(wantedAgain.meta.references[0].documentId === 'doc-monthly-nov')
  assert.notEqual(record.meta.context.intent, 'document')
  assert.match(record.content, /PTW-2026-179/)
  const [scanAgain, checklist] = chat(docsScope, 'Summarise the October scan', 'What is the checklist for hot work?')
  assert.ok(scanAgain.meta.references[0].documentId === 'doc-monthly-oct')
  assert.match(checklist.content, /^Hot Work Permit: 12 checks, 7 of them required\./)
  assert.ok(checklist.meta.references.every((reference) => reference.kind !== 'document'))
  const permitDocs = ask('What documents do I need for hot work?', docsScope)
  assert.equal(permitDocs.meta.context.intent, 'guidance')
  assert.match(permitDocs.content, /It needs a Hot work permit, a trained fire watcher and an extinguisher at the work spot\./)
  assert.ok(permitDocs.meta.references.every((reference) => reference.kind !== 'document'))

  // Questions that merely mention a report topic stay with the live registers/report rules (no uploaded file involved).
  const live = ask('What does the monthly report say?', { ...manager, documents: [] })
  assert.notEqual(live.meta.context.intent, 'document')

  // Without uploaded documents, an explicit request says there are none, while other questions keep their answers.
  const none = ask('What does the uploaded monthly report say about total observations?')
  assert.match(none.content, /^No documents have been uploaded to this project's Downloads library yet\./)
  assert.deepEqual(none.meta.references ?? [], [])
  const noDocsGuidance = ask('What PPE is needed for grinding?')
  assert.match(noDocsGuidance.content, /^PPE: Safety goggles, Face shield, Hand gloves, Ear protection/)
})

test('built-in Downloads forms: static handover, typo tolerance, upload preference, upload-only listings and live-answer guards', () => {
  const builtins = builtinDownloadDocuments()
  const uploads = [
    {
      id: 'doc-monthly-nov', projectId: PROJECT, sectionId: 'monthly', title: 'Monthly Safety Report November 2026',
      description: 'November monthly safety report', fileName: 'monthly-report-nov.txt', mimeType: 'text/plain', sizeBytes: 180,
      createdAt: '2026-12-01T00:00:00.000Z', textFormat: 'text', textNote: '',
      text: 'Monthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180\nOpen: 20\nTraining sessions: 14\nToolbox talks: 32\nMan-hours worked: 125000',
    },
    {
      id: 'doc-hot-work', projectId: PROJECT, sectionId: 'work-permits', title: 'Hot Work Permit Form',
      description: 'Blank hot work permit form', fileName: 'hot-work-permit.pdf', mimeType: 'application/pdf', sizeBytes: 52_000,
      createdAt: '2026-12-02T00:00:00.000Z', textFormat: 'pdf', textNote: '',
      text: 'HOT WORK PERMIT\nGas test before starting work.\nFire watch for 60 minutes after hot work.',
    },
  ]
  const coshhUpload = {
    id: 'doc-coshh', projectId: PROJECT, sectionId: 'coshh', title: 'Site COSHH Assessment',
    description: 'COSHH assessment for site chemicals', fileName: 'COSHH-assessment.pdf', mimeType: 'application/pdf', sizeBytes: 8000,
    createdAt: '2026-12-04T00:00:00.000Z', textFormat: 'pdf', textNote: '',
    text: 'COSHH risk assessment\nChemical: epoxy resin. Wear gloves and goggles.',
  }
  const docsScope = { ...manager, documents: [...uploads, ...builtins] }
  const builtinScope = { ...manager, documents: builtins }
  const confinedUrl = '/downloads/work-permits/CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf'
  const coshhBuiltin = builtins.find((doc) => doc.title === 'COSHH Risk Assessment Sheet')
  const dataSheet = builtins.find((doc) => doc.title === 'Monthly Project Safety Data Sheet – Dec 2026')
  const scoreCard = builtins.find((doc) => doc.title === 'Monthly Safety Performance Score Card – Dec 2026')

  // "Show me the confined space permit" (and the typo) hands over the static built-in form, never an empty live register.
  for (const scope of [builtinScope, docsScope]) {
    for (const question of ['Show me the confined space permit', 'Show me the confindd space permit', 'Show the confined space permit PDF']) {
      const answer = ask(question, scope)
      assert.equal(answer.meta.context.intent, 'document', question)
      assert.equal(answer.meta.context.mode, 'handover', question)
      assert.equal(answer.meta.references.length, 1, question)
      assert.equal(answer.meta.references[0].title, 'Confined Space Work Permit', question)
      assert.equal(answer.meta.references[0].url, confinedUrl, question)
      assert.equal(answer.meta.references[0].documentId, undefined, question)
      assert.equal(answer.meta.references[0].fileName, 'CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf', question)
      assert.equal(answer.meta.references[0].sectionId, 'work-permits', question)
      assert.equal(answer.meta.references[0].kind, 'document', question)
      assert.match(answer.content, /^I found this Downloads document in Work Permits:/, question)
      assert.match(answer.content, /Use Open to preview it, or Download to save a copy\./, question)
    }
  }

  // A built-in form is available in every project; the monthly spreadsheet answers content questions with its own text.
  const coshh = ask('Send me the COSHH assessment', builtinScope)
  assert.equal(coshh.meta.references[0].title, 'COSHH Risk Assessment Sheet')
  assert.equal(coshh.meta.references[0].url, coshhBuiltin.url)
  assert.equal(coshh.meta.references[0].documentId, undefined)
  const sheet = ask('What does the monthly safety data sheet say about man-hours?', docsScope)
  assert.equal(sheet.meta.context.intent, 'document')
  assert.equal(sheet.meta.context.mode, 'content')
  assert.equal(sheet.meta.references[0].title, 'Monthly Project Safety Data Sheet – Dec 2026')
  assert.equal(sheet.meta.references[0].url, dataSheet.url)
  assert.equal(sheet.meta.references[0].documentId, undefined)
  assert.match(sheet.content, /^From the Downloads document "Monthly Project Safety Data Sheet – Dec 2026"/)
  assert.match(sheet.content, /Man Hours Achieved/)

  // An uploaded project document wins when it matches the question at least as well as a built-in form.
  const withCoshhScope = { ...manager, documents: [...uploads, coshhUpload, ...builtins] }
  const coshhUploadAnswer = ask('Send me the COSHH assessment', withCoshhScope)
  assert.equal(coshhUploadAnswer.meta.references[0].documentId, 'doc-coshh')
  assert.equal(coshhUploadAnswer.meta.references[0].url, undefined)
  for (const question of ['I need the hot work permit', 'Show me a document about gas testing', 'I need a document about fire watch']) {
    const answer = ask(question, docsScope)
    assert.equal(answer.meta.references[0].documentId, 'doc-hot-work', question)
    assert.equal(answer.meta.references[0].url, undefined, question)
  }
  // A specific built-in form still wins over an unrelated uploaded form when it matches more of the question.
  const scoreCardAnswer = ask('Show me the monthly score card', docsScope)
  assert.equal(scoreCardAnswer.meta.references[0].title, 'Monthly Safety Performance Score Card – Dec 2026')
  assert.equal(scoreCardAnswer.meta.references[0].url, scoreCard.url)
  assert.equal(scoreCardAnswer.meta.references[0].documentId, undefined)

  // "uploaded" / "library" scoping and listings never masquerade built-in forms as project uploads.
  const missingUpload = ask('Send me the uploaded COSHH assessment', docsScope)
  assert.equal(missingUpload.meta.context.mode, 'not-found')
  assert.match(missingUpload.content, /^I could not find an uploaded document matching that request in Hazardous Substances \(COSHH\) for this project\./)
  assert.deepEqual(missingUpload.meta.references ?? [], [])
  const noUploads = ask('Send me the uploaded COSHH assessment', builtinScope)
  assert.match(noUploads.content, /^No documents have been uploaded to this project's Downloads library yet\. Upload the file in Downloads → Hazardous Substances \(COSHH\), then ask me again\./)
  assert.deepEqual(noUploads.meta.references ?? [], [])
  const uploadedList = ask('Show me the uploaded documents', docsScope)
  assert.equal(uploadedList.meta.context.mode, 'list')
  assert.deepEqual(uploadedList.meta.references.map((reference) => reference.documentId), ['doc-monthly-nov', 'doc-hot-work'])
  assert.ok(uploadedList.meta.references.every((reference) => !reference.url))
  for (const question of ['Show me the uploaded documents', 'Show me the documents']) {
    const answer = ask(question, builtinScope)
    assert.match(answer.content, /^No documents have been uploaded to this project's Downloads library yet\./, question)
    assert.deepEqual(answer.meta.references ?? [], [], question)
  }

  // Live registers, the monthly report, progress report and guidance keep their own answers even with built-ins present.
  for (const question of [
    'Show open permits', 'Show permit status', 'What does the monthly report say?', 'Show the daily progress report',
    'What documents do I need for hot work?', 'What is the checklist for hot work?',
  ]) {
    const answer = ask(question, docsScope)
    assert.notEqual(answer.meta.context?.intent, 'document', question)
    assert.ok((answer.meta.references ?? []).every((reference) => reference.kind !== 'document'), question)
  }

  // Follow-ups: hand over the same built-in form, list built-ins and read the one picked, while upload listings stay uploads.
  const [builtinHandover, sendSame] = chat(builtinScope, 'Show the confined space permit', 'Send me this document')
  assert.equal(builtinHandover.meta.references[0].url, confinedUrl)
  assert.equal(sendSame.meta.context.mode, 'handover')
  assert.equal(sendSame.meta.references[0].url, confinedUrl)
  assert.equal(sendSame.meta.references[0].documentId, undefined)

  const [cards, secondCard, secondCardText] = chat(builtinScope, 'Show me the monthly score card', 'the second one', 'what does it say?')
  assert.equal(cards.meta.context.mode, 'handover')
  assert.deepEqual(cards.meta.references.map((reference) => reference.title), [scoreCard.title, dataSheet.title])
  assert.ok(cards.meta.references.every((reference) => reference.url && !reference.documentId))
  assert.equal(secondCard.meta.references[0].title, dataSheet.title)
  assert.equal(secondCard.meta.references[0].url, dataSheet.url)
  assert.match(secondCardText.content, /^Here is what the Downloads document "Monthly Project Safety Data Sheet – Dec 2026"/)

  const [, uploadsAgain, secondUpload] = chat(docsScope, 'Show me the confined space permit', 'Show me the uploaded documents', 'the second one')
  assert.deepEqual(uploadsAgain.meta.references.map((reference) => reference.documentId), ['doc-monthly-nov', 'doc-hot-work'])
  assert.equal(secondUpload.meta.references[0].documentId, 'doc-hot-work')
  assert.equal(secondUpload.meta.references[0].url, undefined)
})

test('the built-in engine answers well under 150 ms', () => {
  ask('What should I do today?')
  const questions = [
    'What should I do today?', 'How many open observations are there?', 'Who has the most open observations?', 'What changed since yesterday?',
    'Can we start excavation near Block C tomorrow?', 'What PPE is needed for grinding?', 'Who approves a hot work permit?', 'How is compliance worked out?',
    'Create an observation: Edge protection missing at Block C level 3', 'மழை பெய்தால் கிரேன் வேலை செய்யலாமா?', 'Scaffold-la enna check pannanum?',
  ]
  for (const question of questions) {
    const started = performance.now()
    ask(question)
    const took = performance.now() - started
    assert.ok(took < 150, `${question} took ${took.toFixed(1)} ms`)
  }
})
