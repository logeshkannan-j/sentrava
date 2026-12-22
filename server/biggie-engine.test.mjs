// Biggie's built-in engine against the seeded sample project: every kind of question, follow-ups, drafts that ask
// one thing at a time, the briefing, and role rules. Nothing here calls a network.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedTypesForRole, canCreateRecord, canViewType } from './access.mjs'
import { generateAiReply } from './ai.mjs'
import { buildBriefing } from './biggie-briefing.mjs'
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
  assert.match(close.content, /^I can’t close records myself — a person has to do that in SENTRAVA\./)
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
  assert.match(ltifr.content, /SENTRAVA does not hold a lost-time injury rate for this project, so I can explain the sum but not give your figure\./)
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
  assert.match(ask('Can you book me a taxi?').content, /^I can’t do that\. I work only with SENTRAVA’s records and safety guidance/)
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
