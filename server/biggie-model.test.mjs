// Biggie's optional language model. Every request goes to a fake fetch: these tests never touch the network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateAiReply } from './ai.mjs'
import { knowledgeTopicCount } from './biggie-knowledge.mjs'
import { answerWithModel, biggieStatus, chatModelConfig, modelMayAnswer, replyProblem } from './biggie-model.mjs'
import { builtinDownloadDocuments } from './download-catalogue.mjs'
import { validateRecord } from './validation.mjs'

const NOW = new Date('2026-12-22T09:00:00.000Z')
const LOCAL_ENV = { SENTRAVA_AI_BASE_URL: 'http://127.0.0.1:1234/v1', SENTRAVA_AI_MODEL: 'qwen2.5-3b-instruct' }
const DEEPSEEK_ENV = { DEEPSEEK_API_KEY: 'sk-test-never-shown', DEEPSEEK_BASE_URL: 'http://deepseek.test' }

const records = [
  { id: 'r1', code: 'OBS-2026-066', type: 'observation', module: 'Observations', name: 'Missing toe board at Level 18', status: 'Open', owner: 'Civil Zone 2', date: '2026-12-16', priority: 'High', location: 'Level 18', meta: {} },
  { id: 'r2', code: 'OBS-2026-061', type: 'observation', module: 'Observations', name: 'Unsecured cable crossing', status: 'In progress', owner: 'MEP Team 4', date: '2026-12-18', priority: 'Medium', meta: {} },
  { id: 'r3', code: 'PTW-2026-196', type: 'permit', module: 'Permits', name: 'Confined space entry — Sump 2', status: 'Pending approval', owner: 'Meera S.', date: '2026-12-18', priority: 'Critical', meta: {} },
]
const scope = { records, projectName: 'Metro Rail Depot', now: NOW, role: 'safety_manager', roleLabel: 'Safety Manager', ownerName: 'Safety Manager', canView: () => true, canCreate: () => true }
const rulesFor = (message, extra = {}) => generateAiReply({ ...scope, ...extra, message })

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) })
/** A scripted model: each call takes the next reply; every request is kept for the test to read. */
function scripted(...replies) {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    const next = replies.shift()
    if (typeof next === 'function') return next(url, init)
    return next ?? json(500, { error: { message: 'no more replies' } })
  }
  return { fetchImpl, requests }
}
const toolCall = (name, args, id = 'call_1') => json(200, { model: 'qwen2.5-3b-instruct-q4', choices: [{ message: { content: '', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] })
const answer = (content, model = 'qwen2.5-3b-instruct-q4') => json(200, { model, choices: [{ message: { role: 'assistant', content } }] })

test('the model runs only when the administrator set one up, in the order the settings give', () => {
  assert.equal(chatModelConfig({}).enabled, false)
  assert.deepEqual(chatModelConfig(LOCAL_ENV).providers.map((provider) => provider.provider), ['custom'])
  assert.deepEqual(chatModelConfig(DEEPSEEK_ENV).providers.map((provider) => provider.provider), ['deepseek'])
  assert.deepEqual(chatModelConfig({ ...LOCAL_ENV, ...DEEPSEEK_ENV }).providers.map((provider) => provider.provider), ['custom', 'deepseek'])
  assert.deepEqual(chatModelConfig({ ...LOCAL_ENV, ...DEEPSEEK_ENV, AGENT_PROVIDER: 'deepseek' }).providers.map((provider) => provider.provider), ['deepseek', 'custom'])
  // The WhatsApp agent's local Ollama model joins the web chat only when asked for.
  assert.equal(chatModelConfig({ OLLAMA_MODEL: 'qwen3:4b' }).enabled, false)
  assert.deepEqual(chatModelConfig({ OLLAMA_MODEL: 'qwen3:4b', SENTRAVA_AI_CHAT: 'on' }).providers.map((provider) => provider.provider), ['ollama'])
  // Switched off, nothing is sent anywhere, whatever else is set.
  assert.equal(chatModelConfig({ ...LOCAL_ENV, ...DEEPSEEK_ENV, SENTRAVA_AI_CHAT: 'off' }).enabled, false)
  assert.equal(chatModelConfig({ SENTRAVA_AI_BASE_URL: 'http://127.0.0.1:1234/v1' }).enabled, false, 'an address without a model is not enough')
  assert.equal(chatModelConfig({ SENTRAVA_AI_BASE_URL: 'file:///etc/passwd', SENTRAVA_AI_MODEL: 'x' }).enabled, false)
  assert.equal(chatModelConfig({ ...LOCAL_ENV, SENTRAVA_AI_TIMEOUT_MS: '5000' }).timeoutMs, 5000)
  assert.equal(chatModelConfig({ ...LOCAL_ENV, SENTRAVA_AI_TIMEOUT_MS: 'soon' }).timeoutMs, 45000)
})

test('status reports the engine and the knowledge base honestly and never shows a key', () => {
  assert.deepEqual(biggieStatus({}), {
    configured: false, provider: 'local', model: 'local-deterministic', label: 'Local deterministic fallback', engine: 'rules', knowledgeTopics: knowledgeTopicCount(),
  })
  assert.deepEqual(biggieStatus(DEEPSEEK_ENV), {
    configured: true, provider: 'deepseek', model: 'deepseek-flash', label: 'DeepSeek (deepseek-flash) via secure server proxy', engine: 'model', knowledgeTopics: knowledgeTopicCount(),
  })
  assert.equal(biggieStatus(LOCAL_ENV).label, 'qwen2.5-3b-instruct at 127.0.0.1:1234 (local) via the server')
  assert.equal(biggieStatus({ ...DEEPSEEK_ENV, SENTRAVA_AI_CHAT: 'off' }).engine, 'rules')
  const hosted = JSON.stringify(biggieStatus({ SENTRAVA_AI_BASE_URL: 'https://llm.example.test/v1', SENTRAVA_AI_MODEL: 'm', SENTRAVA_AI_API_KEY: 'sk-custom-secret' }))
  assert.equal(hosted.includes('sk-custom-secret'), false)
  assert.equal(JSON.stringify(biggieStatus(DEEPSEEK_ENV)).includes('sk-test-never-shown'), false)
})

test('drafts, questions back, refusals and small talk stay with the built-in engine', () => {
  assert.equal(modelMayAnswer(rulesFor('How many open observations are there?')), true)
  assert.equal(modelMayAnswer(rulesFor('Create an observation: Edge protection missing at Block C level 3')), false)
  assert.equal(modelMayAnswer(rulesFor('Log a near miss')), false)
  assert.equal(modelMayAnswer(rulesFor('Hi')), false)
  assert.equal(modelMayAnswer(rulesFor('How many open observations are there?', { canView: (type) => type !== 'observation' })), false)
  assert.equal(modelMayAnswer({ content: '', meta: {} }), false)
})

test('a model reply is checked: no unknown reference, no figure from nowhere, no claimed action', () => {
  const corpus = 'Observation OBS-2026-066 is open. 2 of 5 observations are open. Compliance 87.1%.'
  assert.equal(replyProblem('OBS-2026-066 is still open; 2 of 5 are open.', corpus), '')
  assert.equal(replyProblem('Compliance is 87.10%.', corpus), '')
  assert.equal(replyProblem('1. Close OBS-2026-066.\n2. Check the edge.', corpus), '', 'list numbers are not figures')
  assert.match(replyProblem('OBS-2026-777 is open.', corpus), /record reference/)
  assert.match(replyProblem('There are 7 open observations.', corpus), /figures not in the context \(7\)/)
  assert.match(replyProblem('I have approved PTW-2026-196.', `${corpus} PTW-2026-196`), /claims an action/)
  assert.match(replyProblem('Done! I logged it.', corpus), /claims an action/)
  assert.equal(replyProblem('Done by: Safety Officer.', corpus), '')
  assert.equal(replyProblem('', corpus), 'empty reply')
})

test('the model looks things up with read-only tools and answers from what they return', async () => {
  const message = 'Which observations are open?'
  const rules = rulesFor(message)
  const { fetchImpl, requests } = scripted(
    toolCall('search_records', { register: 'observation', status: 'Open' }),
    answer('OBS-2026-066 · Missing toe board at Level 18 is open, with Civil Zone 2.\nNext step: fix the toe board and close it.'),
  )
  const result = await answerWithModel({ ...scope, message, history: [], rules, env: LOCAL_ENV, fetchImpl })
  assert.equal(result.content, 'OBS-2026-066 · Missing toe board at Level 18 is open, with Civil Zone 2.\nNext step: fix the toe board and close it.')
  assert.equal(result.meta.engine, 'model')
  assert.equal(result.meta.provider, 'custom')
  assert.equal(result.meta.model, 'qwen2.5-3b-instruct-q4')
  assert.equal(result.meta.language, 'en')
  assert.ok(result.meta.sources.some((source) => source.code === 'OBS-2026-066'))
  assert.deepEqual(result.meta.steps.at(-1), { kind: 'records', label: 'Searched records' })
  assert.deepEqual(result.meta.context, rules.meta.context, 'follow-ups still work after a model answer')

  assert.equal(requests.length, 2)
  const [first, second] = requests
  assert.equal(first.url, 'http://127.0.0.1:1234/v1/chat/completions')
  assert.equal('authorization' in first.headers, false, 'no key is sent to a server that needs none')
  assert.equal(first.body.model, 'qwen2.5-3b-instruct')
  assert.match(first.body.messages[0].content, /^You are Biggie/)
  assert.match(first.body.messages[1].content, /VERIFIED LIVE CONTEXT/)
  assert.ok(first.body.messages[1].content.includes(rules.content), 'the built-in answer is the verified context')
  assert.deepEqual(first.body.messages.at(-1), { role: 'user', content: message })
  assert.deepEqual(first.body.tools.map((tool) => tool.function.name), ['site_overview', 'search_records', 'get_record', 'monthly_report', 'search_guidance', 'lookup_process', 'search_download_documents', 'read_download_document', 'site_risk_intel', 'toolbox_talk', 'review_permit', 'draft_record'])
  const toolMessage = second.body.messages.find((item) => item.role === 'tool')
  assert.match(toolMessage.content, /OBS-2026-066/)
  assert.doesNotMatch(toolMessage.content, /OBS-2026-061/, 'only the open one matched')
})

test('a toolbox talk question about a job answers from that job guidance, not training figures', () => {
  const rules = rulesFor('What should a toolbox talk on hot work cover?')
  assert.equal(rules.meta.context.intent, 'guidance')
  assert.equal(rules.meta.context.topicId, 'hot-work')
  assert.match(rules.content, /Hot Work Permit/)
  assert.equal(rules.meta.references[0].title, 'Hot work: welding, gas cutting and grinding')
  assert.equal(modelMayAnswer(rules), true)
  // Register questions that only mention toolbox talks still go to the register or report.
  const counts = rulesFor('How many toolbox talks are open?')
  assert.notEqual(counts.meta.context.intent, 'guidance')
})

test('the model is grounded in the safety knowledge base and reasons independently over it', async () => {
  const message = 'What are the gas limits before entering a confined space?'
  const rules = rulesFor(message)
  assert.equal(modelMayAnswer(rules), true)
  const { fetchImpl, requests } = scripted(
    toolCall('search_guidance', { query: 'confined space gas limits' }),
    answer('Oxygen must stay between 19.5 % and 23.5 %, flammable gas not above 10 % LEL, hydrogen sulphide not above 10 ppm and carbon monoxide not above 25 ppm. Source: Company permit checklist.'),
  )
  const result = await answerWithModel({ ...scope, message, history: [], rules, env: LOCAL_ENV, fetchImpl })
  assert.equal(result.meta.engine, 'model')
  assert.match(result.content, /19\.5 % and 23\.5 %/)
  assert.deepEqual(result.meta.steps.at(-1), { kind: 'guidance', label: 'Searched the safety guidance' })
  assert.equal(requests.length, 2)
  const system = requests[0].body.messages[0].content
  assert.match(system, /reason independently/i)
  assert.match(system, /break the question into parts/i)
  const grounding = requests[0].body.messages[1].content
  assert.match(grounding, /SAFETY KNOWLEDGE BASE \(87 topics on hazards, controls, permits, checklists and procedures; call search_guidance for the details before answering safety guidance\):/)
  assert.match(grounding, /Hot work: welding, gas cutting and grinding/)
  assert.match(grounding, /Gas testing and safe air limits/)
  const toolMessage = JSON.parse(requests[1].body.messages.find((item) => item.role === 'tool').content)
  assert.equal(toolMessage.results[0].kind, 'guidance')
  assert.equal(toolMessage.results[0].source, 'Company permit checklist')
  assert.ok(toolMessage.results.some((hit) => hit.kind === 'checklist' && hit.title))
  assert.match(JSON.stringify(toolMessage.results), /oxygen 19\.5 % to 23\.5 %/)
  assert.ok(result.meta.references.some((ref) => ref.kind === 'guidance' && ref.note === 'Company permit checklist'))
  assert.ok(result.meta.references.some((ref) => ref.kind === 'checklist' && ref.note === 'Company permit checklist'))

  // Independent reasoning still cannot invent a figure no tool, knowledge topic or context gave it.
  const invented = scripted(
    toolCall('search_guidance', { query: 'confined space gas limits' }),
    answer('Oxygen must stay above 777 % and carbon monoxide below 888 ppm.'),
  )
  assert.equal(await answerWithModel({ ...scope, message, history: [], rules, env: LOCAL_ENV, fetchImpl: invented.fetchImpl }), null)
})

test('the model analyses site risk, builds a toolbox talk and reviews a permit from checked tool results', async () => {
  const message = 'Analyse our top safety risks, prepare a toolbox talk on hot work, and review permit PTW-2026-196.'
  const rules = rulesFor(message)
  const { fetchImpl, requests } = scripted(
    toolCall('site_risk_intel', {}),
    toolCall('toolbox_talk', { topic: 'hot work' }, 'call_2'),
    toolCall('review_permit', { code: 'PTW-2026-196' }, 'call_3'),
    answer('Two observations are overdue, including OBS-2026-066 at Level 18: chase the owner to fix and verify it. For the hot work toolbox talk, remove combustibles within 11 m and keep a fire extinguisher at the work spot. PTW-2026-196 is a confined space permit waiting for approval: complete the safety check and approval before work starts.'),
  )
  const result = await answerWithModel({ ...scope, message, history: [], rules, env: LOCAL_ENV, fetchImpl })
  assert.equal(result.meta.engine, 'model')
  assert.match(result.content, /OBS-2026-066/)
  assert.match(result.content, /11 m/)
  assert.deepEqual(result.meta.steps.slice(-3), [
    { kind: 'records', label: 'Analysed site safety risk' },
    { kind: 'guidance', label: 'Prepared a toolbox talk' },
    { kind: 'checklist', label: 'Reviewed the permit against the checklist' },
  ])
  assert.ok(result.meta.sources.some((source) => source.code === 'PTW-2026-196'))
  assert.ok(result.meta.references.some((ref) => ref.kind === 'guidance' && /Hot work/.test(ref.title) && ref.note === 'Company permit checklist'))
  assert.ok(result.meta.references.some((ref) => ref.kind === 'checklist' && /Hot Work Permit/.test(ref.title)))
  assert.ok(!result.meta.references.some((ref) => ref.title === 'Toolbox talks'), 'guessed guidance is replaced by guidance the model used')

  assert.match(requests[0].body.tools.find((tool) => tool.function.name === 'site_risk_intel').function.description, /overdue and high-risk items/)
  assert.match(requests[0].body.tools.find((tool) => tool.function.name === 'toolbox_talk').function.description, /safety knowledge base/)
  assert.match(requests[0].body.tools.find((tool) => tool.function.name === 'review_permit').function.description, /company permit checklist/)
  assert.match(requests[0].body.messages[0].content, /Use site_risk_intel for a project risk picture/)
  assert.match(requests[0].body.messages[0].content, /review_permit before advising on a specific permit/)
  assert.match(requests[0].body.messages[0].content, /toolbox_talk for a safety briefing or toolbox talk/)
  assert.match(requests[0].body.messages[0].content, /MUST call the matching tool/)

  const intel = JSON.parse(requests[1].body.messages.find((item) => item.role === 'tool').content)
  assert.equal(intel.totals.records, 3)
  assert.equal(intel.totals.overdue, 3)
  assert.ok(intel.watchlist.some((item) => item.code === 'PTW-2026-196' && /waiting for approval/.test(item.why) && item.action))
  assert.ok(intel.watchlist.some((item) => item.code === 'OBS-2026-066' && /past due/.test(item.why)))
  assert.ok(intel.watchlist.some((item) => item.code === 'OBS-2026-061' && /past due/.test(item.why)))
  assert.ok(intel.hotspots.some((spot) => spot.area === 'Level 18' && spot.highRisk === 1))

  const talk = JSON.parse(requests[2].body.messages.filter((item) => item.role === 'tool').at(-1).content)
  assert.equal(talk.kind, 'toolbox_talk')
  assert.equal(talk.topicId, 'hot-work')
  assert.equal(talk.source, 'Company permit checklist')
  assert.match(JSON.stringify(talk.beforeStart), /11 m/)
  assert.equal(talk.checklist.source, 'Company permit checklist')
  assert.ok(talk.checklist.required.some((line) => /fire watcher/i.test(line)))
  assert.ok(talk.discussion.length > 0)

  const permit = JSON.parse(requests[3].body.messages.filter((item) => item.role === 'tool').at(-1).content)
  assert.equal(permit.permit.code, 'PTW-2026-196')
  assert.equal(permit.permitType, 'Confined space')
  assert.equal(permit.statusCheck.waitingForApproval, true)
  assert.equal(permit.statusCheck.overdue, true)
  assert.match(permit.statusCheck.notes.join(' '), /Waiting for approval/)
  assert.equal(permit.checklist.source, 'Company permit checklist')
  assert.match(JSON.stringify(permit.checklist.required), /gas/i)
  assert.equal(permit.guidance.source, 'Company permit checklist')
  assert.ok(permit.guidance.stopWork.length > 0)

  // Tools only cover what the role may see: hidden observations never reach risk analysis, toolbox or review.
  const noObservations = { ...scope, canView: (type) => type !== 'observation' }
  const hidden = scripted(
    toolCall('site_risk_intel', {}),
    toolCall('review_permit', { code: 'OBS-2026-066' }, 'call_2'),
    answer('Only the permit is overdue. OBS-2026-066 is not a permit.'),
  )
  await answerWithModel({ ...noObservations, message: 'What is overdue?', rules: rulesFor('What is overdue?', noObservations), env: LOCAL_ENV, fetchImpl: hidden.fetchImpl })
  const hiddenIntel = JSON.parse(hidden.requests[1].body.messages.find((item) => item.role === 'tool').content)
  assert.doesNotMatch(JSON.stringify(hiddenIntel), /OBS-/)
  assert.equal(hiddenIntel.totals.records, 1)
  const hiddenReview = JSON.parse(hidden.requests[2].body.messages.filter((item) => item.role === 'tool').at(-1).content)
  assert.match(hiddenReview.error, /No record with that reference/)
  assert.doesNotMatch(hidden.requests[0].body.messages[1].content, /OBS-/)

  // A figure or action the tools did not give is still rejected.
  const invented = scripted(toolCall('site_risk_intel', {}), answer('There are 99 overdue observations.'))
  assert.equal(await answerWithModel({ ...scope, message, rules, env: LOCAL_ENV, fetchImpl: invented.fetchImpl }), null)
  const claimed = scripted(toolCall('toolbox_talk', { topic: 'hot work' }), answer('I have sent the toolbox talk to your team.'))
  assert.equal(await answerWithModel({ ...scope, message: 'Prepare a toolbox talk on hot work', rules: rulesFor('Prepare a toolbox talk on hot work'), env: LOCAL_ENV, fetchImpl: claimed.fetchImpl }), null)

  // Unknown permit codes and non-permit records return a checked error, not a guessed review.
  const noPermit = scripted(
    toolCall('review_permit', { code: 'PTW-2026-999' }),
    toolCall('review_permit', { code: 'OBS-2026-066' }, 'call_2'),
    answer('No review is possible for those references.'),
  )
  await answerWithModel({ ...scope, message, rules, env: LOCAL_ENV, fetchImpl: noPermit.fetchImpl })
  const missing = JSON.parse(noPermit.requests[1].body.messages.find((item) => item.role === 'tool').content)
  assert.match(missing.error, /No record with that reference/)
  const wrongType = JSON.parse(noPermit.requests[2].body.messages.filter((item) => item.role === 'tool').at(-1).content)
  assert.match(wrongType.error, /logged as Observation, not a permit/)
})

test('the model searches and reads uploaded Downloads documents, with checks against their text and section scoping', async () => {
  const documents = [
    {
      id: 'doc-nov', projectId: 'PR-2026-001', sectionId: 'monthly', title: 'Monthly Safety Report November 2026',
      description: 'November monthly safety report', fileName: 'monthly-report-nov.txt', mimeType: 'text/plain', sizeBytes: 180,
      createdAt: '2026-12-01T00:00:00.000Z', textFormat: 'text', textNote: '',
      text: 'Monthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180\nOpen: 20\nTraining sessions: 14',
    },
    {
      id: 'doc-scan', projectId: 'PR-2026-001', sectionId: 'monthly', title: 'October 2026 scan',
      description: 'Scanned monthly report', fileName: 'October_2026_scan.pdf', mimeType: 'application/pdf', sizeBytes: 12_000,
      createdAt: '2026-11-02T00:00:00.000Z', textFormat: 'pdf', textNote: 'This PDF has no readable text layer (it may be a scan or image).', text: '',
    },
    {
      id: 'doc-gondola', projectId: 'PR-2026-001', sectionId: 'checklists', title: 'Gondola daily checklist',
      description: 'Blank checklist for site use', fileName: 'Gondola_Checklist.pdf', mimeType: 'application/pdf', sizeBytes: 3000,
      createdAt: '2026-12-03T00:00:00.000Z', textFormat: 'pdf', textNote: '', text: 'Gondola daily checklist\nCheck anchor points and tiebacks every day.',
    },
  ]
  const message = 'What does the uploaded monthly report say about closed observations and training?'
  const rules = rulesFor(message, { documents })
  const { fetchImpl, requests } = scripted(
    toolCall('search_download_documents', { query: 'monthly report total observations closed training', section: 'Monthly Reporting' }),
    toolCall('read_download_document', { document: 'Monthly Safety Report November 2026', query: 'closed training' }, 'call_2'),
    answer('The uploaded Monthly Safety Report November 2026 (monthly-report-nov.txt) records 200 total observations: 180 closed, 20 open and 14 training sessions.'),
  )
  const result = await answerWithModel({ ...scope, documents, message, history: [], rules, env: LOCAL_ENV, fetchImpl })
  assert.equal(result.meta.engine, 'model')
  assert.match(result.content, /180 closed/)
  assert.deepEqual(result.meta.steps.slice(-2), [
    { kind: 'document', label: 'Searched uploaded documents' },
    { kind: 'document', label: 'Read an uploaded document' },
  ])
  assert.deepEqual(result.meta.context, rules.meta.context, 'follow-ups still work after a model answer')
  assert.equal(requests.length, 3)

  // The grounding lists the project's uploads by section and whether their text can be searched.
  const grounding = requests[0].body.messages[1].content
  assert.match(grounding, /UPLOADED DOWNLOADS DOCUMENTS in this project \(3; use search_download_documents \/ read_download_document to look inside\):/)
  assert.match(grounding, /\[Monthly Reporting\] Monthly Safety Report November 2026 \(monthly-report-nov\.txt\) · text searchable/)
  assert.match(grounding, /\[Monthly Reporting\] October 2026 scan \(October_2026_scan\.pdf\) · no readable text/)
  assert.match(grounding, /\[Site Inspection Checklists\] Gondola daily checklist/)
  assert.ok(requests[0].body.tools.some((tool) => tool.function.name === 'search_download_documents'))
  assert.ok(requests[0].body.tools.some((tool) => tool.function.name === 'read_download_document'))

  const searchOutput = JSON.parse(requests[1].body.messages.find((item) => item.role === 'tool').content)
  assert.equal(searchOutput.section, 'Monthly Reporting')
  assert.equal(searchOutput.total, 2)
  assert.deepEqual(searchOutput.documents.map((doc) => doc.id), ['doc-nov', 'doc-scan'])
  assert.match(JSON.stringify(searchOutput.documents[0].matchingLines), /Total observations: 200/)
  assert.equal(searchOutput.documents[1].readable, false)
  assert.match(searchOutput.documents[1].note, /no readable text layer/)

  const readOutput = JSON.parse(requests[2].body.messages.filter((item) => item.role === 'tool').at(-1).content)
  assert.equal(readOutput.id, 'doc-nov')
  assert.match(readOutput.text, /Training sessions: 14/)
  assert.match(JSON.stringify(readOutput.matchingLines), /Closed: 180/)

  // A figure or a claim that the tools and context do not back is still rejected.
  const invented = scripted(
    toolCall('read_download_document', { document: 'doc-nov' }),
    answer('The report records 999 closed observations.'),
  )
  assert.equal(await answerWithModel({ ...scope, documents, message, rules, env: LOCAL_ENV, fetchImpl: invented.fetchImpl }), null)
  const claimed = scripted(answer('I have sent the uploaded monthly report to your team.'))
  assert.equal(await answerWithModel({ ...scope, documents, message, rules, env: LOCAL_ENV, fetchImpl: claimed.fetchImpl }), null)

  // Section and document arguments resolve by name; unknown sections/documents return empty results, not other files.
  const lookup = scripted(
    toolCall('search_download_documents', { query: 'anything', section: 'work permits' }),
    toolCall('read_download_document', { document: 'no-such-file.pdf' }, 'call_2'),
    answer('There is no uploaded work permit document to read.'),
  )
  const none = await answerWithModel({ ...scope, documents, message: 'Send me the uploaded work permit', rules: rulesFor('Send me the uploaded work permit', { documents }), env: LOCAL_ENV, fetchImpl: lookup.fetchImpl })
  assert.equal(none.meta.engine, 'model')
  const emptySearch = JSON.parse(lookup.requests[1].body.messages.find((item) => item.role === 'tool').content)
  assert.equal(emptySearch.section, 'Work Permits')
  assert.equal(emptySearch.total, 0)
  assert.deepEqual(emptySearch.documents, [])
  const unknownRead = JSON.parse(lookup.requests[2].body.messages.filter((item) => item.role === 'tool').at(-1).content)
  assert.match(unknownRead.error, /No uploaded document matches/)
})

test('the model sees built-in Downloads forms separately, searches and reads them, and labels those steps', async () => {
  const builtins = builtinDownloadDocuments()
  const upload = {
    id: 'doc-nov', projectId: 'PR-2026-001', sectionId: 'monthly', title: 'Monthly Safety Report November 2026',
    description: 'November monthly safety report', fileName: 'monthly-report-nov.txt', mimeType: 'text/plain', sizeBytes: 180,
    createdAt: '2026-12-01T00:00:00.000Z', textFormat: 'text', textNote: '',
    text: 'Monthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180\nOpen: 20\nTraining sessions: 14',
  }
  const documents = [upload, ...builtins]
  const message = 'Show me the confined space permit'
  const rules = rulesFor(message, { documents })
  assert.equal(rules.meta.references[0].title, 'Confined Space Work Permit')
  assert.equal(rules.meta.references[0].url, '/downloads/work-permits/CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf')
  assert.equal(rules.meta.references[0].documentId, undefined)
  const { fetchImpl, requests } = scripted(
    toolCall('search_download_documents', { query: 'confined space permit', limit: 1 }),
    toolCall('read_download_document', { document: 'Confined Space Work Permit', query: 'confined space' }, 'call_2'),
    answer('The built-in Confined Space Work Permit form is in Work Permits. Use Open to view it.'),
  )
  const result = await answerWithModel({ ...scope, documents, message, rules, env: LOCAL_ENV, fetchImpl })
  assert.equal(result.meta.engine, 'model')
  assert.equal(result.meta.references[0].url, '/downloads/work-permits/CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf')
  assert.equal(result.meta.references[0].documentId, undefined)
  assert.deepEqual(result.meta.steps.slice(-2), [
    { kind: 'document', label: 'Searched built-in Downloads forms' },
    { kind: 'document', label: 'Read a built-in Downloads form' },
  ])

  // Grounding keeps project uploads and the static built-in catalogue as separate blocks with honest counts.
  const grounding = requests[0].body.messages[1].content
  const blocks = grounding.split('\n\n')
  const uploadBlock = blocks.find((block) => block.startsWith('UPLOADED DOWNLOADS DOCUMENTS'))
  const builtinBlock = blocks.find((block) => block.startsWith('BUILT-IN DOWNLOADS CATALOGUE'))
  assert.match(uploadBlock, /^UPLOADED DOWNLOADS DOCUMENTS in this project \(1; use search_download_documents \/ read_download_document to look inside\):/)
  assert.match(uploadBlock, /\[Monthly Reporting\] Monthly Safety Report November 2026 \(monthly-report-nov\.txt\) · text searchable/)
  assert.doesNotMatch(uploadBlock, /Confined Space Work Permit|Monthly Project Safety Data Sheet/)
  assert.match(builtinBlock, /^BUILT-IN DOWNLOADS CATALOGUE \(19 static forms available to every project, not uploaded project documents; use search_download_documents \/ read_download_document to look inside\):/)
  assert.match(builtinBlock, /\[Work Permits\] Confined Space Work Permit \(CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit\.pdf\) · text searchable/)
  assert.doesNotMatch(builtinBlock, /Monthly Safety Report November 2026/)
  assert.match(requests[0].body.tools.find((tool) => tool.function.name === 'search_download_documents').function.description, /Uploaded project documents are preferred; built-in forms are static files/)

  const searchOutput = JSON.parse(requests[1].body.messages.find((item) => item.role === 'tool').content)
  assert.equal(searchOutput.total, 20)
  assert.equal(searchOutput.uploadedTotal, 1)
  assert.equal(searchOutput.builtinTotal, 19)
  assert.equal(searchOutput.documents[0].id, 'downloads:wp-p08:CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf')
  assert.equal(searchOutput.documents[0].builtin, true)
  assert.equal(searchOutput.documents[0].url, '/downloads/work-permits/CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf')
  assert.equal(searchOutput.documents[0].readable, true)

  const readOutput = JSON.parse(requests[2].body.messages.filter((item) => item.role === 'tool').at(-1).content)
  assert.equal(readOutput.id, 'downloads:wp-p08:CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf')
  assert.equal(readOutput.builtin, true)
  assert.equal(readOutput.url, '/downloads/work-permits/CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf')
  assert.match(readOutput.text, /Confined Space Work Permit/)
})

test('a reply that invents a reference or a figure, or claims an action, is thrown away', async () => {
  const message = 'Which observations are open?'
  const rules = rulesFor(message)
  for (const content of ['OBS-2026-777 is open.', 'There are 9 open observations.', 'I have closed OBS-2026-066 for you.']) {
    const { fetchImpl } = scripted(answer(content))
    assert.equal(await answerWithModel({ ...scope, message, rules, env: LOCAL_ENV, fetchImpl }), null, content)
  }
})

test('errors, empty replies and timeouts fall back to the built-in answer', async () => {
  const message = 'Which observations are open?'
  const rules = rulesFor(message)
  const down = scripted(json(503, { error: { message: 'model server unavailable' } }))
  assert.equal(await answerWithModel({ ...scope, message, rules, env: LOCAL_ENV, fetchImpl: down.fetchImpl }), null)
  const empty = scripted(answer('   '))
  assert.equal(await answerWithModel({ ...scope, message, rules, env: LOCAL_ENV, fetchImpl: empty.fetchImpl }), null)
  const broken = scripted(async () => { throw new TypeError('fetch failed') })
  assert.equal(await answerWithModel({ ...scope, message, rules, env: LOCAL_ENV, fetchImpl: broken.fetchImpl }), null)
  const hanging = scripted((url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))))
  const started = Date.now()
  assert.equal(await answerWithModel({ ...scope, message, rules, env: { ...LOCAL_ENV, SENTRAVA_AI_TIMEOUT_MS: '1500' }, fetchImpl: hanging.fetchImpl }), null)
  assert.ok(Date.now() - started < 5000)
  // Not configured: nothing is called at all.
  const unused = scripted(answer('should not be asked'))
  assert.equal(await answerWithModel({ ...scope, message, rules, env: {}, fetchImpl: unused.fetchImpl }), null)
  assert.equal(unused.requests.length, 0)
})

test('tools only see what the role may see, and a draft from the model is a proposal the role may raise', async () => {
  const message = 'Anything open in observations?'
  const noObservations = { ...scope, canView: (type) => type !== 'observation' }
  const hidden = scripted(toolCall('search_records', { register: 'observation' }), answer('I cannot see that register.'))
  await answerWithModel({ ...noObservations, message, rules: rulesFor('What should I do today?', noObservations), env: LOCAL_ENV, fetchImpl: hidden.fetchImpl })
  const hiddenTool = hidden.requests[1].body.messages.find((item) => item.role === 'tool').content
  assert.match(hiddenTool, /cannot see the Observation register/)
  assert.doesNotMatch(hiddenTool, /OBS-/)
  assert.doesNotMatch(hidden.requests[0].body.messages[1].content, /OBS-/, 'the verified context holds nothing from a hidden register')

  const rules = rulesFor('What should I do today?')
  const drafting = scripted(
    toolCall('draft_record', { register: 'observation', title: 'Loose handrail at Stair 2', location: 'Stair 2', priority: 'High' }),
    answer('I prepared a draft observation for you to check. Nothing is saved until you confirm it.'),
  )
  const drafted = await answerWithModel({ ...scope, message: 'Raise an observation for the loose handrail at Stair 2', rules, env: LOCAL_ENV, fetchImpl: drafting.fetchImpl })
  assert.equal(drafted.meta.proposal.kind, 'create_record')
  assert.equal(drafted.meta.proposal.payload.type, 'observation')
  assert.equal(drafted.meta.proposal.payload.owner, 'Safety Manager')
  assert.deepEqual(validateRecord(drafted.meta.proposal.payload), [])

  const refused = scripted(toolCall('draft_record', { register: 'observation', title: 'Loose handrail' }), answer('Your role cannot raise observations.'))
  const noDraft = await answerWithModel({ ...scope, canCreate: () => false, message: 'Raise an observation', rules, env: LOCAL_ENV, fetchImpl: refused.fetchImpl })
  assert.equal(noDraft.meta.proposal, undefined)
  assert.match(refused.requests[1].body.messages.find((item) => item.role === 'tool').content, /cannot create Observation records/)
})

test('DeepSeek gets its key in the header and thinking switched off; earlier turns go with the question', async () => {
  const message = 'And the permits?'
  const rules = rulesFor('Show permit status')
  const history = [
    { role: 'user', content: 'Which observations are open?' },
    { role: 'assistant', content: 'OBS-2026-066 is open.' },
  ]
  const { fetchImpl, requests } = scripted(answer('PTW-2026-196 · Confined space entry — Sump 2 is waiting for approval.', 'deepseek-flash'))
  const result = await answerWithModel({ ...scope, message, history, rules, env: DEEPSEEK_ENV, fetchImpl })
  assert.equal(result.meta.provider, 'deepseek')
  assert.equal(result.meta.model, 'deepseek-flash')
  assert.equal(requests[0].url, 'http://deepseek.test/chat/completions')
  assert.equal(requests[0].headers.authorization, 'Bearer sk-test-never-shown')
  assert.deepEqual(requests[0].body.thinking, { type: 'disabled' })
  assert.deepEqual(requests[0].body.messages.slice(-3), [...history, { role: 'user', content: message }])
})
