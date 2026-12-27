// Biggie's safety knowledge: the file itself, and finding the right topic in English, Tamil and Tanglish.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PERMIT_TYPES } from './permit-catalog.mjs'
import { registers } from './registers.mjs'
import {
  SOURCE_COMPANY, SOURCE_GENERAL, SOURCE_SENTRAVA, allTopics, bestTopic, checklistFor, guidanceForModel, knowledgeOutline, knowledgeTopicCount, permitTypeIn, processFor,
  searchKnowledge, stepVerbIn, stepsForVerb, topicById,
} from './biggie-knowledge.mjs'

const file = JSON.parse(readFileSync(new URL('../shared/safety-knowledge.json', import.meta.url), 'utf8'))
const permitTypes = new Set(PERMIT_TYPES.map((definition) => definition.type))
const topicOf = (query, options) => bestTopic(query, options)?.topic?.id ?? null

test('the knowledge file holds enough well-formed topics, each with a source', () => {
  assert.ok(file.topics.length >= 60, `only ${file.topics.length} topics`)
  assert.equal(knowledgeTopicCount(), file.topics.length)
  assert.deepEqual(Object.keys(file.sources).sort(), [SOURCE_COMPANY, SOURCE_GENERAL, SOURCE_SENTRAVA].sort())
  const ids = new Set()
  for (const topic of file.topics) {
    assert.match(topic.id, /^[a-z0-9-]+$/, topic.id)
    assert.ok(!ids.has(topic.id), `duplicate id ${topic.id}`)
    ids.add(topic.id)
    assert.ok(topic.title && topic.summary, `${topic.id} needs a title and a summary`)
    assert.ok(Array.isArray(topic.keywords) && topic.keywords.length >= 3, `${topic.id} needs keywords`)
    assert.ok(topic.source in file.sources, `${topic.id} has an unknown source`)
    if (topic.permitType) assert.ok(permitTypes.has(topic.permitType), `${topic.id}: ${topic.permitType} is not a company permit type`)
    if (topic.register) assert.ok(registers[topic.register], `${topic.id}: ${topic.register} is not a register`)
  }
  for (const topic of file.topics) for (const id of topic.related ?? []) assert.ok(ids.has(id), `${topic.id} links to missing ${id}`)
  for (const source of [SOURCE_COMPANY, SOURCE_SENTRAVA, SOURCE_GENERAL]) assert.ok(file.topics.some((topic) => topic.source === source))
  // Tamil and Tanglish words people use on site are part of the keywords.
  assert.ok(file.topics.filter((topic) => topic.keywords.some((word) => /[\u0B80-\u0BFF]/.test(word))).length >= 30)
})

test('company checklist lines are quoted word for word, and every figure comes from the repo’s own material', () => {
  const material = ['./permit-catalog.mjs', '../shared/procedures.json', '../shared/registers.json', '../shared/workflows.json']
    .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
  for (const topic of file.topics.filter((item) => item.source === SOURCE_COMPANY)) {
    for (const line of topic.before ?? []) assert.ok(material.includes(line), `${topic.id}: “${line}” is not in the company checklist`)
  }
  // Limits and figures may only come from the company forms and SANTRA's registers. The two injury-rate
  // formulas carry the standard 1,000,000 and 200,000 bases and a sum marked as a made-up example.
  for (const topic of file.topics) {
    const { id, keywords: _keywords, related: _related, formula, list, ...rest } = topic
    const lines = JSON.stringify({ ...rest, list: list?.title === 'A made-up example' ? undefined : list })
    for (const [figure] of lines.matchAll(/\d+(?:\.\d+)?/g)) {
      assert.match(material, new RegExp(`(^|[^\\d.])${figure.replace('.', '\\.')}(?!\\d)`), `${id}: the figure ${figure} is not in the repo’s material`)
    }
    if (formula && !['frequency-rate', 'severity-rate'].includes(id)) assert.deepEqual([...formula.matchAll(/\d[\d,]*/g)].map(([figure]) => figure).filter((figure) => figure !== '100'), [], `${id}: unexpected figure in the formula`)
  }
})

test('the confined space gas limits match the company permit catalog', () => {
  const gas = topicById('confined-space')
  const lines = [...gas.before, ...gas.controls].join(' ')
  assert.match(lines, /oxygen 19\.5 % to 23\.5 %/)
  assert.match(lines, /flammable gas not above 10 % LEL/)
  assert.match(lines, /hydrogen sulphide not above 10 ppm/)
  assert.match(lines, /carbon monoxide not above 25 ppm/)
  const checklist = checklistFor('Confined space')
  assert.match(checklist.form, /^Confined Space Entry Permit \(form CG-ORG-SFT-P-08-00\)$/)
  assert.equal(checklist.items.length, PERMIT_TYPES.find((definition) => definition.type === 'Confined space').checklist.length)
})

test('search finds the topic in plain English, with typos, and with place names around the job', () => {
  assert.equal(topicOf('What should I check before hot work?'), 'hot-work')
  assert.equal(topicOf('How do I report a near miss?'), 'near-miss')
  assert.equal(topicOf('ladder safety'), 'ladders')
  assert.equal(topicOf('man hole entry'), 'confined-space')
  assert.equal(topicOf('oxygen level for entry'), 'gas-testing')
  assert.equal(topicOf('fire extinguisher types'), 'extinguisher-types')
  assert.equal(topicOf('what is ltifr'), 'frequency-rate')
  assert.equal(topicOf('ear plugs'), 'noise')
  // Misspelt.
  assert.equal(topicOf('harnes inspection'), 'harness')
  assert.equal(topicOf('scafold tag'), 'scaffold-tagging')
  assert.equal(topicOf('confind space'), 'confined-space')
  assert.equal(topicOf('electrcal isolation'), 'electrical-isolation')
  // "near gate" says where, not what.
  assert.equal(topicOf('excavation near gate'), 'excavation')
  assert.equal(topicOf('vehicle checks at the gate'), 'vehicle-gate-checks')
  // Nothing to do with safety: no topic, and no stray match on a short word.
  assert.equal(topicOf('What is the capital of France?'), null)
  assert.equal(topicOf('taxi'), null)
})

test('search understands Tamil and Tanglish', () => {
  assert.equal(topicOf('வெல்டிங் வேலைக்கு முன் என்ன சரிபார்க்க வேண்டும்?'), 'hot-work')
  assert.equal(topicOf('மழை பெய்தால் என்ன செய்வது'), 'weather')
  assert.equal(topicOf('கிரேன் தூக்குதல்'), 'lifting-cranes')
  assert.equal(topicOf('சாரம் பாதுகாப்பு'), 'scaffolds')
  assert.equal(topicOf('தொட்டி சுத்தம் செய்ய', { prefer: { permitType: 'Confined space' } }), 'confined-space')
  assert.equal(topicOf('scaffold-la enna check pannanum'), 'scaffold-tagging')
  assert.equal(topicOf('kuzhi thondum podhu enna pannanum'), 'excavation')
  assert.equal(topicOf('thotti clean panna'), 'confined-space')
  assert.equal(topicOf('confined space la gas test eppadi'), 'confined-space')
  assert.equal(permitTypeIn('வெல்டிங் வேலை'), 'Hot work')
  assert.equal(permitTypeIn('kuzhi thondum'), 'Excavation')
})

test('search returns checklists and procedures as well as guidance, best first', () => {
  const hits = searchKnowledge('hot work permit checklist', { limit: 5 })
  assert.ok(hits.length >= 2)
  assert.ok(hits.some((hit) => hit.kind === 'checklist' && hit.permitType === 'Hot work'))
  assert.ok(hits.every((hit, index) => index === 0 || hits[index - 1].score >= hit.score))
  const procedure = searchKnowledge('LOTO procedure', { kinds: ['procedure'], limit: 1 })[0]
  assert.equal(procedure.register, 'loto')
  assert.deepEqual(searchKnowledge('', { limit: 3 }), [])
})

test('workflows come from the workflow catalog, with hand-back shown as keeping the status', () => {
  const permit = processFor('permit')
  assert.deepEqual(permit.mainPath.map((step) => step.action).slice(0, 3), ['request_permit', 'safety_check_permit', 'approve_permit'])
  const handBack = permit.steps.find((step) => step.action === 'hand_back_permit')
  assert.equal(handBack.to, '')
  assert.deepEqual(handBack.from, ['Active', 'Suspended', 'Expired'])
  assert.equal(permit.steps.find((step) => step.action === 'close_permit').to, 'Closed')
  assert.equal(stepVerbIn('who closes it?'), 'close')
  assert.equal(stepVerbIn('யார் ஒப்புதல் தருவார்'), 'approve')
  assert.ok(stepsForVerb(processFor('ncr'), 'close').length > 0)
  assert.equal(processFor('no_such_register'), null)
  assert.ok(allTopics().length === knowledgeTopicCount())
})

test('the knowledge base can be given to a model as an outline and as sourced guidance results', () => {
  const outline = knowledgeOutline()
  for (const topic of allTopics()) assert.ok(outline.includes(topic.title), topic.title)
  const guidance = guidanceForModel('confined space gas limits', { kinds: ['guidance', 'checklist', 'procedure'], limit: 3 })
  assert.equal(guidance.results[0].kind, 'guidance')
  assert.equal(guidance.results[0].source, SOURCE_COMPANY)
  assert.ok(guidance.results.some((hit) => hit.kind === 'checklist' && hit.title && hit.required))
  assert.match(JSON.stringify(guidance.results), /oxygen 19\.5 % to 23\.5 %/)
  const procedure = guidanceForModel('NCR procedure close', { kinds: ['procedure'], limit: 2 })
  assert.ok(procedure.results.some((hit) => hit.kind === 'procedure' && hit.source === SOURCE_SENTRAVA && hit.steps.length > 0))
  assert.deepEqual(guidanceForModel('', {}), { error: 'No guidance matches.' })
})
