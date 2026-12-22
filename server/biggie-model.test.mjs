// Biggie's optional language model. Every request goes to a fake fetch: these tests never touch the network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateAiReply } from './ai.mjs'
import { knowledgeTopicCount } from './biggie-knowledge.mjs'
import { answerWithModel, biggieStatus, chatModelConfig, modelMayAnswer, replyProblem } from './biggie-model.mjs'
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
  assert.deepEqual(first.body.tools.map((tool) => tool.function.name), ['site_overview', 'search_records', 'get_record', 'monthly_report', 'search_guidance', 'lookup_process', 'draft_record'])
  const toolMessage = second.body.messages.find((item) => item.role === 'tool')
  assert.match(toolMessage.content, /OBS-2026-066/)
  assert.doesNotMatch(toolMessage.content, /OBS-2026-061/, 'only the open one matched')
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
