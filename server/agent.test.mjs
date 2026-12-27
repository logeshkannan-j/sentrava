import test from 'node:test'
import assert from 'node:assert/strict'
import { agentConfig, agentStatus, customProvider, deepSeekProvider, extractWithModel, ollamaProvider, runAgent, toWhatsAppText } from './agent.mjs'
import { allowedTypesForRole } from './access.mjs'
import { builtinDownloadDocuments } from './download-catalogue.mjs'
import { registers } from './registers.mjs'
import { createStore } from './store.mjs'
import { getWorkflowActions } from './workflows.mjs'
import {
  CANCEL_PATTERN, CONFIRM_PATTERN, RESET_PATTERN, claimsUnconfirmedAction, createAgentSession, describePending, detectWhatsAppIntent, executePending,
  matchWorkflowAction, pendingIsLive, resolveRegister, runWhatsAppAgent, snapshotText,
} from './whatsapp-agent.mjs'

const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) })
const passThroughDashboard = (dashboard) => dashboard

test('agent config prefers DeepSeek when a key is set, keeps Ollama as fallback, and can be switched off', () => {
  assert.equal(agentConfig({}).enabled, false)
  assert.equal(agentStatus({}).provider, 'rules')

  const ollamaOnly = agentConfig({ OLLAMA_MODEL: 'qwen3:4b' })
  assert.equal(ollamaOnly.enabled, true)
  assert.deepEqual(ollamaOnly.providers.map((provider) => provider.provider), ['ollama'])
  assert.equal(ollamaOnly.providers[0].baseUrl, 'http://127.0.0.1:11434')
  assert.match(agentStatus({ OLLAMA_MODEL: 'qwen3:4b' }).label, /local, free/)

  const both = agentConfig({ OLLAMA_MODEL: 'qwen3:4b', DEEPSEEK_API_KEY: 'sk-x' })
  assert.deepEqual(both.providers.map((provider) => provider.provider), ['deepseek', 'ollama'])
  const forced = agentConfig({ OLLAMA_MODEL: 'qwen3:4b', DEEPSEEK_API_KEY: 'sk-x', AGENT_PROVIDER: 'ollama' })
  assert.deepEqual(forced.providers.map((provider) => provider.provider), ['ollama', 'deepseek'])

  assert.equal(agentConfig({ OLLAMA_MODEL: 'qwen3:4b', WHATSAPP_AGENT: 'off' }).enabled, false)
  assert.match(agentStatus({ OLLAMA_MODEL: 'qwen3:4b', WHATSAPP_AGENT: 'off' }).label, /switched off/)
})

test('OpenAI-compatible loop executes tool calls with parsed arguments and returns the final answer', async () => {
  const calls = []
  const bodies = []
  const responses = [
    { choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{"code":"OBS-2026-001"}' } }] } }] },
    { choices: [{ message: { content: '**OBS-2026-001** is open.' } }] },
  ]
  const fetchImpl = async (url, init) => {
    bodies.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization })
    return jsonResponse(200, responses.shift())
  }
  const config = agentConfig({ DEEPSEEK_API_KEY: 'sk-test', DEEPSEEK_BASE_URL: 'http://deepseek.test' })
  const result = await runAgent({
    config, system: 'sys', messages: [{ role: 'user', content: 'status of OBS-2026-001?' }],
    tools: [{ name: 'lookup', description: 'd', parameters: { type: 'object', properties: {} } }],
    executeTool: async (name, args) => { calls.push({ name, args }); return { status: 'Open' } },
    fetchImpl,
  })
  assert.equal(result.content, '**OBS-2026-001** is open.')
  assert.equal(result.provider, 'deepseek')
  assert.deepEqual(calls, [{ name: 'lookup', args: { code: 'OBS-2026-001' } }])
  assert.equal(bodies[0].url, 'http://deepseek.test/chat/completions')
  assert.equal(bodies[0].auth, 'Bearer sk-test')
  assert.equal(bodies[0].body.tools[0].function.name, 'lookup')
  assert.deepEqual(bodies[0].body.thinking, { type: 'disabled' })
  const toolMessage = bodies[1].body.messages.find((message) => message.role === 'tool')
  assert.equal(toolMessage.tool_call_id, 'c1')
  assert.deepEqual(JSON.parse(toolMessage.content), { status: 'Open' })
})

test('Ollama loop disables thinking, retries without it when unsupported, and reads text tool calls', async () => {
  const bodies = []
  let first = true
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    bodies.push({ url, body })
    if (first) { first = false; return jsonResponse(400, { error: '"tiny-model" does not support thinking' }) }
    const last = body.messages.at(-1)
    if (last.role === 'tool') return jsonResponse(200, { message: { role: 'assistant', content: `<think>hidden</think>Found ${JSON.parse(last.content).count} records.` } })
    return jsonResponse(200, { message: { role: 'assistant', content: '<tool_call>{"name": "count", "arguments": {"register": "permit"}}</tool_call>' } })
  }
  const config = agentConfig({ OLLAMA_MODEL: 'tiny-model', OLLAMA_BASE_URL: 'http://ollama.test/' })
  const seen = []
  const result = await runAgent({
    config, system: 'sys', messages: [{ role: 'user', content: 'how many permits?' }],
    tools: [{ name: 'count', description: 'd', parameters: { type: 'object', properties: {} } }],
    executeTool: async (name, args) => { seen.push(args); return { count: 4 } },
    fetchImpl,
  })
  assert.equal(result.content, 'Found 4 records.')
  assert.deepEqual(seen, [{ register: 'permit' }])
  assert.equal(bodies[0].url, 'http://ollama.test/api/chat')
  assert.equal(bodies[0].body.think, false)
  assert.equal('think' in bodies[1].body, false, 'retried without the think flag')
  assert.equal(bodies[1].body.keep_alive, '30m')
  const toolMessage = bodies.at(-1).body.messages.find((message) => message.role === 'tool')
  assert.equal(toolMessage.tool_name, 'count')
})

test('a failing provider falls back to the next one, and total failure returns null', async () => {
  const fetchImpl = async (url) => {
    if (url.startsWith('http://deepseek.test')) return jsonResponse(503, { error: { message: 'down' } })
    return jsonResponse(200, { message: { role: 'assistant', content: 'Hello from the local model.' } })
  }
  const warn = console.warn
  console.warn = () => {}
  try {
    const config = agentConfig({ DEEPSEEK_API_KEY: 'sk', DEEPSEEK_BASE_URL: 'http://deepseek.test', OLLAMA_MODEL: 'm', OLLAMA_BASE_URL: 'http://ollama.test' })
    const result = await runAgent({ config, system: 's', messages: [{ role: 'user', content: 'hi' }], tools: [], executeTool: async () => ({}), fetchImpl })
    assert.equal(result.provider, 'ollama')
    assert.equal(result.content, 'Hello from the local model.')

    const allDown = await runAgent({ config, system: 's', messages: [{ role: 'user', content: 'hi' }], tools: [], executeTool: async () => ({}), fetchImpl: async () => jsonResponse(500, {}) })
    assert.equal(allDown, null)
  } finally {
    console.warn = warn
  }
})

test('WhatsApp formatting and confirmation phrases', () => {
  assert.equal(toWhatsAppText('## Summary\n**3 open** permits\n- PTW-1\n- PTW-2\n\n\n\nSee [SANTRA](https://example.test)'), '*Summary*\n*3 open* permits\n• PTW-1\n• PTW-2\n\nSee SANTRA (https://example.test)')
  for (const yes of ['yes', 'YES', 'ok', 'Confirm', 'go ahead', 'seri', 'ஆம்', 'save it', '👍']) assert.ok(CONFIRM_PATTERN.test(yes), yes)
  for (const no of ['no', 'Cancel', 'vendam', 'வேண்டாம்']) assert.ok(CANCEL_PATTERN.test(no), no)
  for (const other of ['yes but change the priority', 'nothing', 'okay show permits']) {
    assert.equal(CONFIRM_PATTERN.test(other) || CANCEL_PATTERN.test(other), false, other)
  }
  assert.ok(RESET_PATTERN.test('new chat'))
  assert.equal(resolveRegister('permits'), 'permit')
  assert.equal(resolveRegister('Work Permit'), 'permit')
  assert.equal(resolveRegister('PTW'), 'permit')
  assert.equal(resolveRegister('observations'), 'observation')
  assert.equal(resolveRegister('no such thing'), null)
  assert.equal(pendingIsLive({ kind: 'create_record', createdAt: new Date().toISOString() }), true)
  assert.equal(pendingIsLive({ kind: 'create_record', createdAt: new Date(Date.now() - 31 * 60_000).toISOString() }), false)
})

test('agent tools stay inside the sender’s role, and drafts are only saved by executePending', () => {
  const store = createStore(':memory:', { seed: true })
  try {
    const projectId = 'PR-2026-001'
    const gate = { actorId: 'wa.gate', name: 'Gate User', role: 'gate_operator' }
    const gateSession = createAgentSession({ store, identity: gate, projectId, permittedProjects: [projectId], allowedTypes: allowedTypesForRole('gate_operator'), scopedDashboard: passThroughDashboard })
    return Promise.resolve()
      .then(async () => {
        const denied = await gateSession.execute('search_records', { register: 'incident' })
        assert.match(denied.error, /not available/)
        const deniedDraft = await gateSession.execute('draft_record', { register: 'observation', title: 'Gap' })
        assert.match(deniedDraft.error, /cannot create/)
        const deniedSwitch = await gateSession.execute('switch_project', { project: 'PR-2026-014' })
        assert.match(deniedSwitch.error, /not assigned/)
        assert.equal(gateSession.state.pending, null)

        const officer = { actorId: 'wa.safety', name: 'Meera S.', role: 'safety_officer' }
        const allowed = allowedTypesForRole('safety_officer')
        const session = createAgentSession({ store, identity: officer, projectId, permittedProjects: [projectId], allowedTypes: allowed, scopedDashboard: passThroughDashboard })
        const found = await session.execute('search_records', { register: 'observations', filter: 'open', limit: 3 })
        assert.equal(found.register, 'Observation')
        assert.ok(found.records.length > 0 && found.records.length <= 3)
        assert.ok(found.records.every((record) => /^OBS-/.test(record.code)))
        const detail = await session.execute('get_record', { code: found.records[0].code })
        assert.equal(detail.found, true)
        assert.ok(Array.isArray(detail.availableActions))

        const incomplete = await session.execute('draft_record', { register: 'toolbox_talk', title: 'Working at height' })
        if (allowed === '*' || allowed.includes('toolbox_talk')) {
          assert.equal(incomplete.ok, false)
          assert.ok(incomplete.problems.length > 0)
          assert.ok(incomplete.requiredFields.some((field) => field.key === 'topic'))
        }
        assert.equal(session.state.pending, null)

        const before = store.listRecords({ projectIds: [projectId], type: 'observation', query: 'Agent unit guardrail' }).total
        const drafted = await session.execute('draft_record', { register: 'observation', title: 'Agent unit guardrail', priority: 'high', location: 'Deck 4' })
        assert.equal(drafted.ok, true)
        assert.equal(drafted.saved, false)
        assert.equal(store.listRecords({ projectIds: [projectId], type: 'observation', query: 'Agent unit guardrail' }).total, before, 'drafting must not save')
        assert.match(describePending(session.state.pending, 'Metro Rail Depot'), /not saved yet[\s\S]*Priority: High[\s\S]*Reply \*YES\*/)

        // Evidence-gated workflow steps are refused over WhatsApp.
        const evidenceStep = await session.execute('draft_status_change', { code: found.records.find((record) => record.status === 'Open')?.code ?? found.records[0].code, action: 'assign corrective action' })
        assert.equal(evidenceStep.ok, false)

        const saved = executePending({ pending: session.state.pending, store, identity: officer, permittedProjects: [projectId], allowedTypes: allowed })
        assert.equal(saved.ok, true)
        assert.match(saved.message, /Observation saved\* — OBS-2026-\d+/)
        const created = store.listRecords({ projectIds: [projectId], type: 'observation', query: 'Agent unit guardrail' }).records[0]
        assert.equal(created.priority, 'High')
        assert.equal(created.location, 'Deck 4')
        assert.equal(created.status, 'Open')

        // Permissions are checked again at confirmation time.
        const refused = executePending({ pending: { ...session.state.pending }, store, identity: gate, permittedProjects: [projectId], allowedTypes: allowedTypesForRole('gate_operator') })
        assert.equal(refused.ok, false)

        // A generic-lifecycle record can be progressed after confirmation.
        const admin = { actorId: 'wa.admin', name: 'Admin', role: 'org_admin' }
        const genericType = Object.keys(registers).find((type) => registers[type].initialStatus === 'Open'
          && getWorkflowActions({ type, status: 'Open' }, 'org_admin').some((action) => action.action === 'start_work' && !action.evidence.length))
        assert.ok(genericType, 'expected a register using the generic lifecycle')
        const register = registers[genericType]
        const meta = Object.fromEntries((register.fields ?? []).filter((field) => field.required).map((field) => [field.key, field.options?.[0] ?? (field.type === 'number' ? 1 : field.type === 'date' ? '2026-12-21' : 'Test value')]))
        const record = store.createRecord({ module: register.module, type: genericType, name: 'Agent transition test', owner: 'Admin', status: 'Open', date: '2026-12-21', priority: 'Medium', meta }, { projectId })
        const adminSession = createAgentSession({ store, identity: admin, projectId, permittedProjects: [projectId], allowedTypes: '*', scopedDashboard: passThroughDashboard })
        const change = await adminSession.execute('draft_status_change', { code: record.code, action: 'start work' })
        assert.equal(change.ok, true)
        assert.equal(store.getRecord(record.id, [projectId]).status, 'Open', 'drafting a status change must not apply it')
        const applied = executePending({ pending: adminSession.state.pending, store, identity: admin, permittedProjects: [projectId], allowedTypes: '*' })
        assert.equal(applied.ok, true)
        assert.equal(store.getRecord(record.id, [projectId]).status, 'In progress')
        const stale = executePending({ pending: adminSession.state.pending, store, identity: admin, permittedProjects: [projectId], allowedTypes: '*' })
        assert.equal(stale.ok, false, 'replaying a confirmed change is rejected by the version check')
      })
      .finally(() => store.close())
  } catch (error) {
    store.close()
    throw error
  }
})

test('intent routing sends reports and status changes to deterministic drafting and everything else to chat', () => {
  const cases = {
    'There is a loose scaffold board at Block B level 3, someone could fall. Please log it.': 'report',
    'create an observation about loose cables': 'report',
    'can you log a near miss for me': 'report',
    'oru board loose-a irukku, log pannunga': 'report',
    'There is a missing guardrail at Deck 4': 'maybe_report',
    'Worker without helmet near the batching plant': 'maybe_report',
    'approve PTW-2026-196': 'status_change',
    'Complete NCR-2026-014, cube retest passed': 'status_change',
    'can you close OBS-2026-066': 'status_change',
    'Is PTW-2026-196 approved?': 'chat',
    'what happened to INC-2026-004 after we closed it': 'chat',
    'site-la evlo observations open-ah irukku?': 'chat',
    'Any permits waiting for approval?': 'chat',
    'how do I report a near miss?': 'chat',
    'fire extinguisher inspections due this week': 'chat',
    'open observations please': 'chat',
    'hi Biggie': 'chat',
  }
  for (const [text, expected] of Object.entries(cases)) assert.equal(detectWhatsAppIntent(text), expected, text)
})

test('safety checks catch claimed actions; workflow verbs map to actions; the snapshot quotes real numbers', () => {
  assert.equal(claimsUnconfirmedAction('I\u2019ve logged an unsafe condition for you.'), true)
  assert.equal(claimsUnconfirmedAction('It has been recorded as OBS-2026-014.'), true)
  assert.equal(claimsUnconfirmedAction('PTW-2026-171 was closed on 12 Dec.'), false)
  assert.equal(claimsUnconfirmedAction('Want me to prepare an observation?'), false)

  const actions = [{ action: 'approve', to: 'Approved' }, { action: 'reject', to: 'Rejected' }, { action: 'start_work', to: 'In progress' }]
  assert.deepEqual(matchWorkflowAction('please approve it', actions).map((item) => item.action), ['approve'])
  assert.deepEqual(matchWorkflowAction('start work on NCR-2026-018', actions).map((item) => item.action), ['start_work'])
  assert.deepEqual(matchWorkflowAction('mark it as rejected', actions).map((item) => item.action), ['reject'])
  assert.deepEqual(matchWorkflowAction('close it', actions), [])

  const text = snapshotText({
    project: { code: 'PR-1', name: 'Depot' },
    stats: { compliancePercent: 91, complianceTargetPercent: 95, activePermits: 4, permitsPendingApproval: 1, openObservations: 7, overdueObservations: 2 },
    topAlerts: [{ code: 'PTW-2026-196', title: 'Confined space', status: 'Pending approval', priority: 'Critical', due: '2026-12-18' }],
    pendingApprovals: [],
  }, '2026-12-21')
  assert.match(text, /Live snapshot of Depot \(PR-1\)/)
  assert.match(text, /Permits: 4 active, 1 pending approval/)
  assert.match(text, /Observations: 7 open, 2 overdue/)
  assert.match(text, /PTW-2026-196 Confined space \(Pending approval, Critical, due 2026-12-18\)/)
  assert.match(text, /Waiting for approval: none/)
  assert.equal(/undefined/.test(text), false)
})

test('extraction uses constrained JSON on Ollama and a forced tool call on OpenAI-compatible providers', async () => {
  const schema = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] }
  const ollamaBodies = []
  const ollama = await extractWithModel({
    config: agentConfig({ OLLAMA_MODEL: 'tiny' }), system: 'sys', messages: [{ role: 'user', content: 'loose board' }], name: 'draft_record', schema,
    fetchImpl: async (url, init) => { ollamaBodies.push(JSON.parse(init.body)); return jsonResponse(200, { message: { content: '{"title":"Loose board"}' } }) },
  })
  assert.deepEqual(ollama.args, { title: 'Loose board' })
  assert.deepEqual(ollamaBodies[0].format, schema)
  assert.equal(ollamaBodies[0].tools, undefined)
  assert.equal(ollamaBodies[0].options.num_ctx, 4096)

  const cloudBodies = []
  const cloud = await extractWithModel({
    config: agentConfig({ DEEPSEEK_API_KEY: 'sk-x' }), system: 'sys', messages: [{ role: 'user', content: 'loose board' }], name: 'draft_record', schema,
    fetchImpl: async (url, init) => {
      cloudBodies.push(JSON.parse(init.body))
      return jsonResponse(200, { choices: [{ message: { tool_calls: [{ id: 'x', type: 'function', function: { name: 'draft_record', arguments: '{"title":"Loose board"}' } }] } }] })
    },
  })
  assert.deepEqual(cloud.args, { title: 'Loose board' })
  assert.deepEqual(cloudBodies[0].tool_choice, { type: 'function', function: { name: 'draft_record' } })

  const broken = await extractWithModel({ config: agentConfig({ OLLAMA_MODEL: 'tiny' }), system: 's', messages: [], name: 'x', schema, fetchImpl: async () => jsonResponse(200, { message: { content: 'not json' } }) })
  assert.equal(broken, null)
})

test('WhatsApp agent drafts reports from one structured call and status changes without any model call', async () => {
  const store = createStore(':memory:', { seed: true })
  const identity = { actorId: 'wa.unit', name: 'Meera S.', role: 'safety_officer' }
  const common = { store, identity, projectId: 'PR-2026-001', permittedProjects: ['PR-2026-001'], allowedTypes: allowedTypesForRole('safety_officer'), scopedDashboard: passThroughDashboard, today: '2026-12-21' }
  const config = agentConfig({ OLLAMA_MODEL: 'tiny' })
  const requests = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    requests.push(body)
    if (body.format) return jsonResponse(200, { message: { content: JSON.stringify({ is_report: true, register: 'observation', title: 'Loose scaffold board at Block B level 3', description: 'Loose board, someone could fall.', priority: 'High', location: 'Block B, Level 3' }) } })
    return jsonResponse(200, { message: { content: 'Hello!' } })
  }

  const report = await runWhatsAppAgent({ ...common, text: 'There is a loose scaffold board at Block B level 3, someone could fall. Please log it.', config, fetchImpl })
  assert.equal(requests.length, 1, 'one constrained call, no tool loop')
  assert.match(requests[0].system ?? requests[0].messages[0].content, /Registers you may use/)
  assert.match(report.reply, /^Got it, Meera\. I've prepared this for you/)
  assert.match(report.reply, /\*New Observation — not saved yet\*/)
  assert.match(report.reply, /Location: Block B, Level 3/)
  assert.equal(report.state.pending.kind, 'create_record')
  assert.equal(report.state.pending.body.priority, 'High')

  const injury = await runWhatsAppAgent({ ...common, text: 'A worker fell from the ladder at Deck 2 and is bleeding, log it', config, fetchImpl })
  assert.match(injury.reply, /^⚠️ \*Safety first:\*/)

  // Status changes never reach the model.
  requests.length = 0
  const start = await runWhatsAppAgent({ ...common, text: 'start work on NCR-2026-018', config, fetchImpl })
  assert.equal(requests.length, 0)
  assert.equal(start.provider, 'sentrava')
  assert.match(start.reply, /\*Status change — not applied yet\*/)
  assert.match(start.reply, /Open → In progress/)
  assert.equal(start.state.pending.kind, 'transition')

  const ask = await runWhatsAppAgent({ ...common, text: 'complete NCR-2026-014', config, fetchImpl })
  assert.match(ask.reply, /What's the reason for moving NCR-2026-014/)
  assert.equal(ask.state.pending.kind, 'awaiting_reason')
  const tooShort = await runWhatsAppAgent({ ...common, text: 'yes', pending: ask.state.pending, config, fetchImpl })
  assert.match(tooShort.reply, /slightly longer reason/)
  const reasoned = await runWhatsAppAgent({ ...common, text: 'Cube retest passed at 32 MPa', pending: ask.state.pending, config, fetchImpl })
  assert.match(reasoned.reply, /In progress → Completed/)
  assert.match(reasoned.reply, /Reason: Cube retest passed at 32 MPa/)
  const applied = executePending({ pending: reasoned.state.pending, store, identity, permittedProjects: ['PR-2026-001'], allowedTypes: allowedTypesForRole('safety_officer') })
  assert.equal(applied.ok, true)

  const inline = await runWhatsAppAgent({ ...common, text: 'NCR-2026-018 start work please', config, fetchImpl })
  assert.match(inline.reply, /Status change — not applied yet/)
  const unknown = await runWhatsAppAgent({ ...common, text: 'approve PTW-2026-999', config, fetchImpl })
  assert.match(unknown.reply, /couldn't find PTW-2026-999/)
  const evidence = await runWhatsAppAgent({ ...common, text: 'close OBS-2026-066', config, fetchImpl })
  assert.match(evidence.reply, /Which step should I prepare\?/)
  assert.equal(requests.length, 0)

  // A chat reply that claims to have saved something is rejected.
  const claimFetch = async () => jsonResponse(200, { message: { content: 'I have logged it for you.' } })
  const claim = await runWhatsAppAgent({ ...common, text: 'hello there', config, fetchImpl: claimFetch })
  assert.equal(claim.rejected, true)
  // A request to "reply YES" without a draft is removed from the answer.
  const yesFetch = async () => jsonResponse(200, { message: { content: 'PTW-2026-196 is pending approval. Just say YES when ready.' } })
  const yes = await runWhatsAppAgent({ ...common, text: 'hello there', config, fetchImpl: yesFetch })
  assert.equal(yes.reply, 'PTW-2026-196 is pending approval.')
  store.close()
})

test('the WhatsApp agent is infused with the safety knowledge base and can look guidance up independently', async () => {
  const store = createStore(':memory:', { seed: true })
  const identity = { actorId: 'wa.guide', name: 'Meera S.', role: 'safety_officer' }
  const common = { store, identity, projectId: 'PR-2026-001', permittedProjects: ['PR-2026-001'], allowedTypes: allowedTypesForRole('safety_officer'), scopedDashboard: passThroughDashboard, today: '2026-12-21' }
  const session = createAgentSession(common)
  const direct = await session.execute('search_safety_guidance', { query: 'confined space gas limits' })
  assert.equal(direct.results[0].kind, 'guidance')
  assert.equal(direct.results[0].source, 'Company permit checklist')
  assert.ok(direct.results.some((hit) => hit.kind === 'checklist' && hit.title && hit.required.length > 0))
  assert.match(JSON.stringify(direct.results), /oxygen 19\.5 % to 23\.5 %/)
  const procedure = await session.execute('search_safety_guidance', { query: 'NCR procedure close', limit: 3 })
  assert.ok(procedure.results.some((hit) => hit.kind === 'procedure' && hit.source === 'SANTRA procedure' && hit.steps.length > 0))
  assert.deepEqual(await session.execute('search_safety_guidance', {}), { error: 'query is required.' })

  // The live loop: the model looks the guidance up, gets sourced results, and answers from them.
  const config = agentConfig({ OLLAMA_MODEL: 'tiny' })
  const bodies = []
  let calls = 0
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    bodies.push(body)
    calls += 1
    if (calls === 1) return jsonResponse(200, { message: { role: 'assistant', content: '<tool_call>{"name": "search_safety_guidance", "arguments": {"query": "confined space gas limits"}}</tool_call>' } })
    return jsonResponse(200, { message: { role: 'assistant', content: 'For confined space entry, check the gas readings: oxygen 19.5 % to 23.5 %, flammable gas not above 10 % LEL, hydrogen sulphide not above 10 ppm and carbon monoxide not above 25 ppm. Source: company permit checklist.' } })
  }
  const result = await runWhatsAppAgent({ ...common, text: 'What are the gas limits before entering a confined space?', config, fetchImpl })
  assert.deepEqual(result.toolsUsed, ['search_safety_guidance'])
  assert.equal(result.provider, 'ollama')
  assert.match(result.reply, /19\.5 % to 23\.5 %/)
  assert.equal(bodies.length, 2)
  const system = bodies[0].messages[0].content
  assert.match(system, /Think independently:/)
  assert.match(system, /Safety knowledge index \(87 topics; call search_safety_guidance for the details\):/)
  assert.match(system, /Gas testing and safe air limits/)
  assert.match(system, /Live snapshot of/)
  assert.ok(bodies[0].tools.some((tool) => tool.function.name === 'search_safety_guidance'))
  assert.match(bodies[0].tools.find((tool) => tool.function.name === 'search_safety_guidance').function.description, /safety knowledge base/)
  const toolMessage = bodies[1].messages.find((message) => message.role === 'tool' && message.tool_name === 'search_safety_guidance')
  const output = JSON.parse(toolMessage.content)
  assert.equal(output.results[0].source, 'Company permit checklist')
  assert.match(JSON.stringify(output.results), /oxygen 19\.5 % to 23\.5 %/)
  store.close()
})

test('the WhatsApp agent runs ultra safety tools: risk analysis, toolbox talk, permit review and Downloads reading', async () => {
  const store = createStore(':memory:', { seed: true })
  const identity = { actorId: 'wa.ultra', name: 'Meera S.', role: 'safety_officer' }
  const documents = [{
    id: 'doc-nov', projectId: 'PR-2026-001', sectionId: 'monthly', title: 'Monthly Safety Report November 2026',
    description: 'November monthly safety report', fileName: 'monthly-report-nov.txt', mimeType: 'text/plain', sizeBytes: 180,
    createdAt: '2026-12-01T00:00:00.000Z', textFormat: 'text', textNote: '',
    text: 'Monthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180\nOpen: 20\nTraining sessions: 14',
  }, ...builtinDownloadDocuments()]
  const common = {
    store, identity, projectId: 'PR-2026-001', permittedProjects: ['PR-2026-001'], allowedTypes: allowedTypesForRole('safety_officer'),
    scopedDashboard: passThroughDashboard, today: '2026-12-21',
  }
  const session = createAgentSession({ ...common, loadDocuments: async () => documents })

  const intel = await session.execute('site_risk_intel', {})
  assert.ok(intel.totals.open > 0)
  assert.ok(intel.watchlist.some((item) => item.code === 'PTW-2026-179' && /past its valid-until date/.test(item.why) && item.action))
  assert.ok(intel.watchlist.some((item) => item.code === 'PTW-2026-196' && /waiting for approval/.test(item.why)))
  assert.ok(intel.hotspots.every((spot) => spot.area && spot.area !== 'Metro Rail Depot' && spot.area !== 'All zones'))
  assert.doesNotMatch(JSON.stringify(intel.hotspots), /Organization|Local node|Cloud|SharePoint/)

  const talk = await session.execute('toolbox_talk', { topic: 'confined space' })
  assert.equal(talk.kind, 'toolbox_talk')
  assert.equal(talk.topicId, 'confined-space')
  assert.equal(talk.source, 'Company permit checklist')
  assert.equal(talk.checklist.form, 'Confined Space Entry Permit (form CG-ORG-SFT-P-08-00)')
  assert.match(JSON.stringify(talk.beforeStart), /Oxygen is checked and is above 19\.5 %/)
  const unknownTalk = await session.execute('toolbox_talk', { topic: 'xyzzy nonsense' })
  assert.match(unknownTalk.error, /No safety topic matches/)

  const permit = await session.execute('review_permit', { code: 'PTW-2026-196' })
  assert.equal(permit.permit.code, 'PTW-2026-196')
  assert.equal(permit.permitType, 'Confined space')
  assert.equal(permit.statusCheck.waitingForApproval, true)
  assert.match(permit.statusCheck.notes.join(' '), /Waiting for approval/)
  assert.equal(permit.checklist.source, 'Company permit checklist')
  assert.ok(permit.guidance.stopWork.length > 0)
  assert.match((await session.execute('review_permit', { code: 'OBS-2026-066' })).error, /logged as Observation, not a permit/)
  assert.match((await session.execute('review_permit', { code: 'PTW-2026-999' })).error, /No record PTW-2026-999/)

  const found = await session.execute('search_download_documents', { query: 'monthly report closed observations', section: 'Monthly Reporting' })
  assert.equal(found.documents[0].id, 'doc-nov')
  assert.match(JSON.stringify(found.documents[0].matchingLines), /Closed: 180/)
  const read = await session.execute('read_download_document', { document: 'doc-nov', query: 'training sessions' })
  assert.match(read.text, /Training sessions: 14/)
  assert.match(JSON.stringify(read.matchingLines), /Training sessions: 14/)
  const builtIn = await session.execute('search_download_documents', { query: 'confined space permit' })
  assert.ok(builtIn.documents.some((doc) => doc.builtin === true && doc.section === 'Work Permits'))

  // Without a document loader the Downloads tools refuse instead of guessing; other tools still work.
  const plain = createAgentSession(common)
  assert.match((await plain.execute('search_download_documents', { query: 'permit' })).error, /not available/)
  assert.ok((await plain.execute('site_risk_intel', {})).totals.records > 0)

  // The live loop: the model reviews the permit with the tool and answers from the checked result.
  const config = agentConfig({ OLLAMA_MODEL: 'tiny' })
  const bodies = []
  let calls = 0
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    bodies.push(body)
    calls += 1
    if (calls === 1) return jsonResponse(200, { message: { role: 'assistant', content: '<tool_call>{"name": "review_permit", "arguments": {"code": "PTW-2026-196"}}</tool_call>' } })
    return jsonResponse(200, { message: { role: 'assistant', content: 'PTW-2026-196 is waiting for approval and its date 2026-12-18 has passed. Complete the safety check and approval before work starts; stop work if it has already started.' } })
  }
  const result = await runWhatsAppAgent({ ...common, text: 'Review permit PTW-2026-196 before the crew starts', config, fetchImpl, loadDocuments: async () => documents })
  assert.deepEqual(result.toolsUsed, ['review_permit'])
  assert.match(result.reply, /waiting for approval/)
  assert.match(result.reply, /Complete the safety check/)
  const system = bodies[0].messages[0].content
  assert.match(system, /Use site_risk_intel/)
  assert.match(system, /toolbox_talk for a toolbox talk/)
  assert.match(system, /review_permit before advising/)
  assert.match(system, /call search_download_documents/)
  assert.ok(bodies[0].tools.some((tool) => tool.function.name === 'site_risk_intel'))
  assert.ok(bodies[0].tools.some((tool) => tool.function.name === 'toolbox_talk'))
  assert.ok(bodies[0].tools.some((tool) => tool.function.name === 'review_permit'))
  assert.ok(bodies[0].tools.some((tool) => tool.function.name === 'search_download_documents'))
  const toolMessage = bodies[1].messages.find((message) => message.role === 'tool' && message.tool_name === 'review_permit')
  const output = JSON.parse(toolMessage.content)
  assert.equal(output.permit.code, 'PTW-2026-196')
  assert.equal(output.checklist.source, 'Company permit checklist')
  store.close()
})

test('a custom OpenAI-compatible server needs an address and a model, gets a key only when one is set, and reports the model it served', async () => {
  assert.equal(customProvider({}), null)
  assert.equal(customProvider({ SENTRAVA_AI_BASE_URL: 'http://127.0.0.1:1234/v1' }), null)
  assert.equal(customProvider({ SENTRAVA_AI_MODEL: 'qwen2.5-3b-instruct' }), null)
  assert.equal(customProvider({ SENTRAVA_AI_BASE_URL: 'ftp://models.test/v1', SENTRAVA_AI_MODEL: 'm' }), null)
  assert.equal(customProvider({ SENTRAVA_AI_BASE_URL: 'not an address', SENTRAVA_AI_MODEL: 'm' }), null)
  const local = customProvider({ SENTRAVA_AI_BASE_URL: 'http://127.0.0.1:1234/v1/', SENTRAVA_AI_MODEL: 'qwen2.5-3b-instruct' })
  assert.deepEqual({ provider: local.provider, kind: local.kind, baseUrl: local.baseUrl, apiKey: local.apiKey, local: local.local }, { provider: 'custom', kind: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: '', local: true })
  assert.equal(local.label, 'qwen2.5-3b-instruct at 127.0.0.1:1234 (local)')
  const hosted = customProvider({ SENTRAVA_AI_BASE_URL: 'https://llm.example.test/v1', SENTRAVA_AI_MODEL: 'm', SENTRAVA_AI_API_KEY: 'sk-custom' })
  assert.equal(hosted.local, false)
  assert.equal(hosted.label, 'm at llm.example.test')
  // The WhatsApp agent keeps its own providers: these settings are for Biggie's web chat.
  assert.equal(agentConfig({ SENTRAVA_AI_BASE_URL: 'http://127.0.0.1:1234/v1', SENTRAVA_AI_MODEL: 'm' }).enabled, false)
  assert.deepEqual(agentConfig({ DEEPSEEK_API_KEY: 'sk-x', OLLAMA_MODEL: 'qwen3:4b' }).providers, [deepSeekProvider({ DEEPSEEK_API_KEY: 'sk-x' }), ollamaProvider({ OLLAMA_MODEL: 'qwen3:4b' })])

  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    return jsonResponse(200, { model: 'served-model-q4', choices: [{ message: { content: 'Fine.' } }] })
  }
  const ask = (provider) => runAgent({ config: { enabled: true, providers: [provider], timeoutMs: 5000 }, system: 's', messages: [{ role: 'user', content: 'hi' }], tools: [], executeTool: async () => ({}), fetchImpl, logPrefix: '[test]' })
  const fromLocal = await ask(local)
  assert.deepEqual({ content: fromLocal.content, provider: fromLocal.provider, model: fromLocal.model, responseModel: fromLocal.responseModel }, { content: 'Fine.', provider: 'custom', model: 'qwen2.5-3b-instruct', responseModel: 'served-model-q4' })
  assert.equal(seen[0].url, 'http://127.0.0.1:1234/v1/chat/completions')
  assert.equal('authorization' in seen[0].headers, false)
  assert.equal(seen[0].body.thinking, undefined, 'only DeepSeek gets the thinking switch')
  await ask(hosted)
  assert.equal(seen[1].headers.authorization, 'Bearer sk-custom')
})
