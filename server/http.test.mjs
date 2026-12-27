import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { createServer as createNetServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { allowedTypesForRole, canCreateRecord, canViewType, createTypesForRole } from './access.mjs'
import { hasUnknownRecordCodes } from './deepseek.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-http-test-'))
const children = []

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolvePort(port))
    })
  })
}

async function startServer(name, env = {}) {
  const port = await freePort()
  const child = spawn(process.execPath, [resolve(root, 'server/index.mjs')], {
    cwd: root,
    // AI and tunnel settings from the developer's shell must not leak into tests unless a test sets them.
    env: { ...process.env, OLLAMA_MODEL: '', AGENT_PROVIDER: '', SENTRAVA_AI_BASE_URL: '', SENTRAVA_AI_MODEL: '', SENTRAVA_AI_API_KEY: '', SENTRAVA_AI_CHAT: '', WHATSAPP_AGENT: '', WHATSAPP_WEBHOOK_PORT: '', HOST: '', SENTRAVA_SERVE_APP: '', SENTRAVA_DEMO_SIGN_IN: '', SENTRAVA_WORKSPACE_FILE: 'none', ...env, SENTRAVA_DB_PATH: join(tempDir, `${name}.sqlite`), WHATSAPP_TUNNEL_INFO: join(tempDir, `${name}-tunnel.json`), API_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { output += chunk })
  children.push(child)
  const baseUrl = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} server exited early (${child.exitCode}): ${output}`)
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return { baseUrl, stop: () => child.kill() }
    } catch { /* not listening yet */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100))
  }
  throw new Error(`${name} server did not start in time: ${output}`)
}

async function api(baseUrl, path, { method = 'GET', projectId, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(projectId ? { 'x-project-id': projectId } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: response.status, data, headers: response.headers }
}

const DEMO_PASSWORD = 'Sentrava@2026'
const bearer = (token) => ({ authorization: `Bearer ${token}` })

async function loginAs(baseUrl, username, password = DEMO_PASSWORD) {
  return api(baseUrl, '/api/auth/login', { method: 'POST', body: { username, password } })
}

const WHATSAPP_APP_SECRET = 'http-test-app-secret'
function signWhatsApp(raw) {
  return `sha256=${createHmac('sha256', WHATSAPP_APP_SECRET).update(raw).digest('hex')}`
}

async function postWhatsAppWebhook(baseUrl, messages, { signature } = {}) {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'WABA-TEST',
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          messages: messages.map((message) => ({
            from: message.from, id: message.id, timestamp: '1766000000', type: 'text', text: { body: message.text },
          })),
        },
      }],
    }],
  }
  const raw = JSON.stringify(payload)
  const response = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? signWhatsApp(raw) },
    body: raw,
  })
  const text = await response.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: response.status, data }
}

let main
let restricted
let authServer
let whatsappServer
let agentServer
let agentWebhookPort
let deepseekServer
let mockGraphServer
let mockDeepSeekServer
let mockOllamaServer
const mockGraph = { requests: [], counter: 0 }
const mockDeepSeek = { requests: [], counter: 0, mode: 'normal' }
const mockOllama = { requests: [], mode: 'normal' }
const DEEPSEEK_TEST_KEY = 'sk-test-deepseek-key-never-exposed'
const RULES_PHONE_ID = '1234567890'
const AGENT_PHONE_ID = '5550001111'

/** Text replies the mock Graph API received for one business phone number (typing indicators excluded). */
const graphTexts = (phoneNumberId = RULES_PHONE_ID) => mockGraph.requests.filter((request) => request.body?.type === 'text' && request.url.includes(`/${phoneNumberId}/messages`))

/** Webhook replies are sent in the background, so wait until the expected number of replies has arrived. */
async function waitForGraphTexts(count, phoneNumberId = RULES_PHONE_ID, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (graphTexts(phoneNumberId).length < count) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${count} WhatsApp replies on ${phoneNumberId} (got ${graphTexts(phoneNumberId).length}).`)
    await new Promise((resolveWait) => setTimeout(resolveWait, 25))
  }
  return graphTexts(phoneNumberId)[count - 1]
}

/** Send one inbound WhatsApp message and return the text of the reply it produced. */
async function askWhatsApp(baseUrl, phoneNumberId, message) {
  const before = graphTexts(phoneNumberId).length
  const response = await postWhatsAppWebhook(baseUrl, [message])
  assert.equal(response.status, 200)
  assert.equal(response.data.processed, 1)
  const reply = await waitForGraphTexts(before + 1, phoneNumberId)
  return reply.body.text.body
}

const delay = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms))

before(async () => {
  mockGraphServer = createHttpServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    let body = {}
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { body = {} }
    mockGraph.counter += 1
    const messageId = `wamid.mock-${mockGraph.counter}`
    mockGraph.requests.push({ url: request.url, method: request.method, authorization: request.headers.authorization, body, messageId })
    if (request.headers.authorization === 'Bearer expired-token') {
      response.writeHead(401, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'Error validating access token: Session has expired on Friday, 18-Dec-26 05:00:00 PST.', type: 'OAuthException', code: 190 } }))
      return
    }
    if (request.method === 'GET' && request.url.includes('?fields=')) {
      // Phone-number lookup used by the WhatsApp health check.
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ display_phone_number: '+1 555-000-1234', verified_name: 'SANTRA Test', webhook_configuration: { application: 'https://sentrava.example/api/whatsapp/webhook' }, id: '1234567890' }))
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: messageId }] }))
  })
  await new Promise((resolveListen) => mockGraphServer.listen(0, '127.0.0.1', resolveListen))
  const graphPort = mockGraphServer.address().port

  mockDeepSeekServer = createHttpServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    let body = {}
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { body = {} }
    mockDeepSeek.counter += 1
    mockDeepSeek.requests.push({ url: request.url, method: request.method, authorization: request.headers.authorization, body })
    if (mockDeepSeek.mode === 'error') {
      response.writeHead(503, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'mock DeepSeek upstream unavailable' } }))
      return
    }
    const grounding = (body.messages ?? []).find((message) => message.role === 'system' && /VERIFIED LIVE CONTEXT/.test(message.content ?? ''))?.content ?? ''
    const verifiedCode = grounding.match(/\b[A-Z]{2,6}-\d{2,5}(?:-\d+)?\b/)?.[0] ?? ''
    const content = mockDeepSeek.mode === 'unknown-code'
      ? 'DeepSeek draft: reference OBS-2026-999 came from outside the verified records.'
      : `DeepSeek Flash briefing: Metro Rail Depot verified from local records${verifiedCode ? `, including ${verifiedCode}` : ''}.`
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ model: 'deepseek-flash-mock', choices: [{ message: { role: 'assistant', content } }] }))
  })
  await new Promise((resolveListen) => mockDeepSeekServer.listen(0, '127.0.0.1', resolveListen))
  const deepSeekPort = mockDeepSeekServer.address().port
  deepseekServer = await startServer('deepseek', {
    DEEPSEEK_API_KEY: DEEPSEEK_TEST_KEY,
    DEEPSEEK_BASE_URL: `http://127.0.0.1:${deepSeekPort}`,
  })

  main = await startServer('main', { DEEPSEEK_API_KEY: '', DEEPSEEK_MODEL: '', DEEPSEEK_BASE_URL: '' })
  restricted = await startServer('restricted', { SENTRAVA_DEV_ROLE: 'gate_operator', SENTRAVA_DEV_PROJECTS: 'PR-2026-001', SENTRAVA_DEV_ACTOR_ID: 'gate.http-test', DEEPSEEK_API_KEY: '' })
  authServer = await startServer('auth', { SENTRAVA_AUTH_REQUIRED: 'true', SENTRAVA_SHOW_DEMO_CREDENTIALS: 'true', DEEPSEEK_API_KEY: '' })
  // Scripted stand-in for a local Ollama model: it calls SANTRA tools and only repeats what they return.
  mockOllamaServer = createHttpServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    let body = {}
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { body = {} }
    mockOllama.requests.push({ url: request.url, body })
    const reply = (message) => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ model: body.model, done: true, message: { role: 'assistant', content: '', ...message } }))
    }
    if (mockOllama.mode === 'error') {
      response.writeHead(500, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: 'mock ollama unavailable' }))
      return
    }
    const last = body.messages?.at(-1) ?? {}
    if (body.format) {
      // Constrained JSON extraction for site reports.
      const said = String(last.content ?? '').toLowerCase()
      const draft = said.includes('guardrail')
        ? { is_report: true, register: 'observation', title: 'Missing guardrail at Deck 4', description: 'Guardrail missing at the Deck 4 edge.', priority: 'High', location: 'Deck 4' }
        : said.includes('loose cables')
          ? { is_report: true, register: 'observation', title: 'Loose cables on the walkway', description: 'Loose cables across the walkway.', priority: 'Medium', location: '' }
          : { is_report: false, register: 'observation', title: '', description: '', priority: 'Medium', location: '' }
      return reply({ content: JSON.stringify(draft) })
    }
    if (mockOllama.mode === 'claim') return reply({ content: 'Done! I have logged it for you.' })
    if (last.role === 'tool') {
      let data = {}
      try { data = JSON.parse(last.content) } catch { data = {} }
      if (data.error) return reply({ content: `Sorry — ${data.error}` })
      if (last.tool_name === 'search_records') {
        if (mockOllama.mode === 'hallucinate') return reply({ content: 'The worst one is OBS-2026-999.' })
        return reply({ content: `**Open observations: ${data.totalMatching}**\n- ${data.records.slice(0, 3).map((record) => `${record.code} ${record.title}`).join('\n- ')}` })
      }
      if (last.tool_name === 'draft_record') return reply({ content: data.ok ? 'Draft is ready.' : `I need more details: ${(data.problems ?? []).join(' ')}` })
      return reply({ content: 'Done.' })
    }
    const text = String(last.content ?? '').toLowerCase()
    if (text.includes('open observations')) return reply({ tool_calls: [{ function: { name: 'search_records', arguments: { register: 'observation', filter: 'open' } } }] })
    if (text.includes('guardrail')) return reply({ tool_calls: [{ function: { name: 'draft_record', arguments: { register: 'observation', title: 'Missing guardrail at Deck 4', priority: 'High', location: 'Deck 4' } } }] })
    if (text.includes('incidents')) return reply({ tool_calls: [{ function: { name: 'search_records', arguments: { register: 'incident' } } }] })
    return reply({ content: 'Vanakkam! How can I help on site today?' })
  })
  await new Promise((resolveListen) => mockOllamaServer.listen(0, '127.0.0.1', resolveListen))
  const ollamaPort = mockOllamaServer.address().port
  agentWebhookPort = await freePort()
  agentServer = await startServer('whatsapp-agent', {
    DEEPSEEK_API_KEY: '',
    OLLAMA_MODEL: 'mock-model',
    OLLAMA_BASE_URL: `http://127.0.0.1:${ollamaPort}`,
    AGENT_TIMEOUT_MS: '8000',
    WHATSAPP_ACCESS_TOKEN: 'agent-access-token',
    WHATSAPP_PHONE_NUMBER_ID: AGENT_PHONE_ID,
    WHATSAPP_VERIFY_TOKEN: 'agent-verify',
    WHATSAPP_APP_SECRET: WHATSAPP_APP_SECRET,
    WHATSAPP_API_BASE_URL: `http://127.0.0.1:${graphPort}`,
    WHATSAPP_WEBHOOK_PORT: String(agentWebhookPort),
    WHATSAPP_AUTHORIZED_USERS: JSON.stringify({
      '919876543210': { role: 'safety_officer', projects: ['PR-2026-001'], actorId: 'wa.safety', name: 'Meera (WhatsApp)' },
      '919000000001': { role: 'gate_operator', projects: ['PR-2026-001'], actorId: 'wa.gate', name: 'Gate (WhatsApp)' },
    }),
  })

  whatsappServer = await startServer('whatsapp', {
    DEEPSEEK_API_KEY: '',
    WHATSAPP_ACCESS_TOKEN: 'test-access-token',
    WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_VERIFY_TOKEN: 'verify-secret',
    WHATSAPP_APP_SECRET: WHATSAPP_APP_SECRET,
    WHATSAPP_API_BASE_URL: `http://127.0.0.1:${graphPort}`,
    WHATSAPP_AUTHORIZED_USERS: JSON.stringify({
      '919876543210': { role: 'safety_officer', projects: ['PR-2026-001'], actorId: 'wa.safety', name: 'Meera (WhatsApp)' },
      '919000000001': { role: 'gate_operator', projects: ['PR-2026-001'], actorId: 'wa.gate', name: 'Gate (WhatsApp)' },
    }),
  })
})

after(() => {
  for (const child of children) child.kill()
  mockGraphServer?.close()
  mockDeepSeekServer?.close()
  mockOllamaServer?.close()
  try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* files may still be locked on Windows */ }
})

test('health and context expose all permitted projects while honouring the active project', async () => {
  const health = await api(main.baseUrl, '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.data.status, 'ok')

  const context = await api(main.baseUrl, '/api/context', { projectId: 'PR-2026-001' })
  assert.equal(context.status, 200)
  assert.equal(context.data.projectId, 'PR-2026-001')
  assert.equal(context.data.role, 'org_admin')
  assert.equal(context.data.actorId, 'local-developer')
  assert.deepEqual(context.data.projects.map((project) => project.id), ['PR-2026-001', 'PR-2026-014', 'PR-2026-021'])

  const allScope = await api(main.baseUrl, '/api/context', { projectId: 'all' })
  assert.equal(allScope.status, 200)
  assert.equal(allScope.data.projectId, 'all')
  assert.equal(allScope.data.projects.length, 3)

  const denied = await api(main.baseUrl, '/api/context', { projectId: 'PR-9999-999' })
  assert.equal(denied.status, 403)
})

test('dashboard and overview are database-backed for the selected scope', async () => {
  const dashboard = await api(main.baseUrl, '/api/dashboard', { projectId: 'PR-2026-001' })
  assert.equal(dashboard.status, 200)
  assert.deepEqual(dashboard.data.kpis, { projects: 1, workforceInside: 2, activePermits: 2, openObservations: 2 })
  assert.ok(Array.isArray(dashboard.data.safetyTrend) && dashboard.data.safetyTrend.length > 0)
  assert.ok(Array.isArray(dashboard.data.alerts))

  const overview = await api(main.baseUrl, '/api/overview', { projectId: 'PR-2026-001' })
  assert.equal(overview.status, 200)
  assert.ok(overview.data.zones.length >= 4)
  assert.ok(overview.data.gates.length >= 2)
  assert.ok(overview.data.emergencyPoints.length >= 1)
  assert.ok(overview.data.fireEquipment.length >= 1)
  assert.ok(overview.data.zones.every((zone) => Number.isFinite(zone.x) && Number.isFinite(zone.y) && Number.isFinite(zone.w) && Number.isFinite(zone.h)))
})

test('records validate input, reject duplicate references, and can be fetched by id', async () => {
  const payload = {
    module: 'Observations', type: 'observation', name: 'HTTP test — edge protection gap', code: 'OBS-HTTP-001',
    owner: 'local-developer', status: 'Open', date: '2026-12-17', priority: 'High', location: 'Block C', description: 'Missing guardrail on level 3 edge.',
  }

  const allScope = await api(main.baseUrl, '/api/records', { method: 'POST', projectId: 'all', body: payload })
  assert.equal(allScope.status, 409)

  const invalid = await api(main.baseUrl, '/api/records', { method: 'POST', projectId: 'PR-2026-001', body: { ...payload, date: '2026-02-30', code: '' } })
  assert.equal(invalid.status, 400)
  assert.ok(invalid.data.details.some((issue) => /date/.test(issue)))
  assert.ok(invalid.data.details.some((issue) => /code/.test(issue)))

  const created = await api(main.baseUrl, '/api/records', { method: 'POST', projectId: 'PR-2026-001', body: payload })
  assert.equal(created.status, 201)
  assert.equal(created.data.record.code, 'OBS-HTTP-001')
  assert.equal(created.data.record.version, 1)

  const duplicate = await api(main.baseUrl, '/api/records', { method: 'POST', projectId: 'PR-2026-001', body: { ...payload, name: 'Different name, same reference' } })
  assert.equal(duplicate.status, 409)

  const fetched = await api(main.baseUrl, `/api/records/${created.data.record.id}`, { projectId: 'PR-2026-001' })
  assert.equal(fetched.status, 200)
  assert.equal(fetched.data.record.name, payload.name)
  assert.ok(Array.isArray(fetched.data.record.workflowActions))

  const wrongScope = await api(main.baseUrl, `/api/records/${created.data.record.id}`, { projectId: 'PR-2026-014' })
  assert.equal(wrongScope.status, 404)

  const missing = await api(main.baseUrl, '/api/records/does-not-exist', { projectId: 'PR-2026-001' })
  assert.equal(missing.status, 404)

  // Draft-only edit policy: a fresh Open observation is no longer editable as a draft.
  const lockedEdit = await api(main.baseUrl, `/api/records/${created.data.record.id}`, { method: 'PATCH', projectId: 'PR-2026-001', body: { location: 'Block D' } })
  assert.equal(lockedEdit.status, 403)
})

test('permit approval enforces expected version and separation of duties through HTTP', async () => {
  const list = await api(main.baseUrl, '/api/records?type=permit&q=PTW-2026-196', { projectId: 'PR-2026-001' })
  assert.equal(list.status, 200)
  const permit = list.data.records.find((record) => record.code === 'PTW-2026-196')
  assert.ok(permit, 'seeded pending permit should be listed')
  assert.equal(permit.status, 'Pending approval')
  assert.deepEqual(permit.workflowActions, [], 'permit steps are signed on the permit document')

  // The one-click approval is gone: it must be signed on the permit document.
  const oneClick = await api(main.baseUrl, `/api/records/${permit.id}/transitions`, {
    method: 'POST', projectId: 'PR-2026-001', body: { action: 'approve_permit', expectedVersion: permit.version, reason: 'Gas test and confined space controls verified on site' },
  })
  assert.equal(oneClick.status, 409)

  const document = await api(main.baseUrl, `/api/permits/${permit.id}`, { projectId: 'PR-2026-001' })
  assert.equal(document.status, 200)
  assert.equal(document.data.permit.progress.stage, 'Submitted')

  const stale = await api(main.baseUrl, `/api/permits/${permit.id}/actions`, {
    method: 'POST', projectId: 'PR-2026-001', body: { action: 'reject_permit', expectedVersion: permit.version + 5, reason: 'Gas test readings are missing' },
  })
  assert.equal(stale.status, 409)
  const shortReason = await api(main.baseUrl, `/api/permits/${permit.id}/actions`, {
    method: 'POST', projectId: 'PR-2026-001', body: { action: 'reject_permit', expectedVersion: permit.version, reason: 'ok' },
  })
  assert.equal(shortReason.status, 400)
  const rejected = await api(main.baseUrl, `/api/permits/${permit.id}/actions`, {
    method: 'POST', projectId: 'PR-2026-001', body: { action: 'reject_permit', expectedVersion: permit.version, reason: 'Gas test readings are missing' },
  })
  assert.equal(rejected.status, 200)
  assert.equal(rejected.data.permit.record.status, 'Draft')

  // The same person cannot request and then check a permit.
  const fresh = rejected.data.permit
  const saved = await api(main.baseUrl, `/api/permits/${permit.id}/document`, {
    method: 'PUT', projectId: 'PR-2026-001',
    body: {
      expectedVersion: fresh.record.version,
      data: {
        validFromAt: new Date(Date.now() - 60000).toISOString(), validToAt: new Date(Date.now() + 4 * 3600000).toISOString(),
        hazards: ['Toxic or low-oxygen air'], ppe: ['Safety helmet', 'Breathing apparatus'], typeFields: { standbyPerson: 'Kumar' },
        isolations: [{ point: 'Sump 2 pump isolator', kind: 'Electrical', lockNo: 'L-2', tagNo: 'T-2', isolatedBy: 'Ravi', verified: true }],
      },
    },
  })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  const signature = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAYCAAAAABv36SYAAAAG0lEQVR42mP4TyFgGDVg1IBRA0YNGDVgOBkAAM9C+kzM7FgpAAAAAElFTkSuQmCC'
  const requested = await api(main.baseUrl, `/api/permits/${permit.id}/sign`, {
    method: 'POST', projectId: 'PR-2026-001', body: { slot: 'request', expectedVersion: saved.data.permit.record.version, method: 'drawn', image: signature },
  })
  assert.equal(requested.status, 200, JSON.stringify(requested.data))
  const selfCheck = await api(main.baseUrl, `/api/permits/${permit.id}/sign`, {
    method: 'POST', projectId: 'PR-2026-001', body: { slot: 'check', expectedVersion: requested.data.permit.record.version, method: 'typed', typedName: 'Local developer' },
  })
  assert.equal(selfCheck.status, 403)

  const history = await api(main.baseUrl, `/api/records/${permit.id}/history`, { projectId: 'PR-2026-001' })
  assert.equal(history.status, 200)
  assert.equal(history.data.events[0].action, 'request_permit')
  assert.equal(history.data.events[0].actorId, 'local-developer')
  assert.equal(history.data.events[1].action, 'reject_permit')
  assert.equal(history.data.events.at(-1).action, 'submit_for_approval')
})

test('gate scan and gate actions enforce eligibility, direction and project scope', async () => {
  const gate = await api(main.baseUrl, '/api/gate', { projectId: 'PR-2026-001' })
  assert.equal(gate.status, 200)
  assert.equal(gate.data.canOperate, true)
  assert.ok(Array.isArray(gate.data.events))

  const scan = await api(main.baseUrl, '/api/gate/scan', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'wrk-08421' } })
  assert.equal(scan.status, 200)
  assert.equal(scan.data.found, true)
  assert.equal(scan.data.kind, 'worker')
  assert.equal(scan.data.suggestedDirection, 'OUT')

  const unknown = await api(main.baseUrl, '/api/gate/scan', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'UNKNOWN-8841', logDenied: true } })
  assert.equal(unknown.status, 200)
  assert.equal(unknown.data.found, false)
  assert.equal(unknown.data.eligible, false)

  const pendingVisitor = await api(main.baseUrl, '/api/gate/scan', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'VIS-0209' } })
  assert.equal(pendingVisitor.status, 200)
  assert.equal(pendingVisitor.data.found, true)
  assert.equal(pendingVisitor.data.eligible, false)

  const allScope = await api(main.baseUrl, '/api/gate/action', { method: 'POST', projectId: 'all', body: { code: 'WRK-08421', direction: 'OUT' } })
  assert.equal(allScope.status, 409)

  const exit = await api(main.baseUrl, '/api/gate/action', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'WRK-08421', direction: 'OUT', gate: 'North Gate', method: 'QR scan' } })
  assert.equal(exit.status, 200)
  assert.equal(exit.data.ok, true)
  assert.ok(exit.data.event.id)
  assert.equal(exit.data.scan.suggestedDirection, 'IN')

  const repeatExit = await api(main.baseUrl, '/api/gate/action', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'WRK-08421', direction: 'OUT' } })
  assert.equal(repeatExit.status, 409)

  const deniedVisitor = await api(main.baseUrl, '/api/gate/action', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'VIS-0209', direction: 'IN', logDenied: true } })
  assert.equal(deniedVisitor.status, 403)
  assert.equal(deniedVisitor.data.scan.eligible, false)
  // The gate register says who was refused: a known pass keeps its own name and kind.
  const afterRefusal = await api(main.baseUrl, '/api/gate', { projectId: 'PR-2026-001' })
  const refusedVisitor = afterRefusal.data.events.find((event) => event.code === 'VIS-0209' && event.result === 'Denied')
  assert.ok(refusedVisitor, 'the refused visitor is in the gate register')
  assert.equal(refusedVisitor.kind, 'visitor')
  assert.equal(refusedVisitor.name, pendingVisitor.data.name)
  assert.notEqual(refusedVisitor.name, 'Unregistered credential')
  const refusedUnknown = afterRefusal.data.events.find((event) => event.code === 'UNKNOWN-8841' && event.result === 'Denied')
  assert.equal(refusedUnknown?.name, 'Unregistered credential', 'a card the site has never seen is still logged as unregistered')

  const unknownAction = await api(main.baseUrl, '/api/gate/action', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'NOPE-0000', direction: 'IN' } })
  assert.equal(unknownAction.status, 404)

  const after = await api(main.baseUrl, '/api/gate', { projectId: 'PR-2026-001' })
  assert.equal(after.data.stats.insideWorkers, gate.data.stats.insideWorkers - 1)
  assert.ok(after.data.events.length >= gate.data.events.length + 2)
})

test('Biggie replies from live data and proposals only persist after confirmation', async () => {
  const empty = await api(main.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: '   ' } })
  assert.equal(empty.status, 400)

  const seededCount = (await api(main.baseUrl, '/api/ai/conversations', { projectId: 'PR-2026-001' })).data.conversations.length

  const briefing = await api(main.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: "Give me today's briefing", language: 'en' } })
  assert.equal(briefing.status, 200)
  assert.ok(briefing.data.conversation.id)
  assert.equal(briefing.data.conversation.messages.length, 2)
  assert.match(briefing.data.reply.content, /Metro Rail Depot/)
  assert.ok(briefing.data.reply.meta.sources.length > 0)
  const briefingConversationId = briefing.data.conversation.id

  const isolation = await api(main.baseUrl, `/api/ai/conversations/${briefingConversationId}`, { projectId: 'PR-2026-014' })
  assert.equal(isolation.status, 404)

  const tamil = await api(main.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: 'இன்றைய பாதுகாப்பு நிலை என்ன?' } })
  assert.equal(tamil.status, 200)
  assert.equal(tamil.data.reply.meta.language, 'ta')
  assert.match(tamil.data.reply.content, /[\u0B80-\u0BFF]/)

  const before = await api(main.baseUrl, '/api/records?type=observation&limit=100', { projectId: 'PR-2026-001' })
  const proposal = await api(main.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: 'Create an observation: Edge protection missing at Block C level 3' } })
  assert.equal(proposal.status, 200)
  const card = proposal.data.reply.meta.proposal
  assert.equal(card.kind, 'create_record')
  assert.equal(card.payload.type, 'observation')
  assert.equal(card.payload.module, 'Observations')

  const stillBefore = await api(main.baseUrl, '/api/records?type=observation&limit=100', { projectId: 'PR-2026-001' })
  assert.equal(stillBefore.data.total, before.data.total, 'proposal must not persist before confirmation')

  const confirmed = await api(main.baseUrl, '/api/records', { method: 'POST', projectId: 'PR-2026-001', body: card.payload })
  assert.equal(confirmed.status, 201)
  assert.equal(confirmed.data.record.type, 'observation')

  const conversations = await api(main.baseUrl, '/api/ai/conversations', { projectId: 'PR-2026-001' })
  assert.equal(conversations.status, 200)
  assert.equal(conversations.data.conversations.length, seededCount + 3)

  const removed = await api(main.baseUrl, `/api/ai/conversations/${briefingConversationId}`, { method: 'DELETE', projectId: 'PR-2026-001' })
  assert.equal(removed.status, 200)
  const gone = await api(main.baseUrl, `/api/ai/conversations/${briefingConversationId}`, { projectId: 'PR-2026-001' })
  assert.equal(gone.status, 404)
})

test('Biggie reports its provider honestly and never exposes the DeepSeek key to clients', async () => {
  const localStatus = await api(main.baseUrl, '/api/ai/status')
  assert.equal(localStatus.status, 200)
  assert.deepEqual(localStatus.data, {
    configured: false, provider: 'local', model: 'local-deterministic', label: 'Local deterministic fallback', engine: 'rules', knowledgeTopics: localStatus.data.knowledgeTopics,
  })
  assert.ok(localStatus.data.knowledgeTopics >= 60)
  const localSystem = await api(main.baseUrl, '/api/system')
  assert.equal(localSystem.status, 200)
  assert.equal(localSystem.data.ai.configured, false)
  assert.equal(localSystem.data.ai.provider, 'local')
  assert.equal(localSystem.data.checks.find((check) => check.name === 'Biggie engine').detail, 'Local deterministic fallback')

  const localChat = await api(main.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: "Give me today's briefing", language: 'en' } })
  assert.equal(localChat.status, 200)
  assert.equal(localChat.data.reply.meta.provider, 'local')
  assert.equal(localChat.data.reply.meta.model, 'local-deterministic')

  const proxyStatus = await api(deepseekServer.baseUrl, '/api/ai/status')
  assert.equal(proxyStatus.status, 200)
  assert.deepEqual(proxyStatus.data, {
    configured: true, provider: 'deepseek', model: 'deepseek-flash', label: 'DeepSeek (deepseek-flash) via secure server proxy', engine: 'model', knowledgeTopics: proxyStatus.data.knowledgeTopics,
  })
  const proxySystem = await api(deepseekServer.baseUrl, '/api/system')
  assert.equal(proxySystem.data.ai.configured, true)
  assert.equal(proxySystem.data.ai.provider, 'deepseek')
  assert.equal(proxySystem.data.ai.model, 'deepseek-flash')
  assert.equal(proxySystem.data.checks.find((check) => check.name === 'Biggie engine').detail, 'DeepSeek (deepseek-flash) via secure server proxy')
  for (const payload of [proxyStatus.data, proxySystem.data]) {
    const text = JSON.stringify(payload)
    assert.equal(text.includes(DEEPSEEK_TEST_KEY), false)
    assert.equal(text.includes('apiKey'), false)
  }

  // Guard: only references already present in the verified answer are allowed through a proxy reply.
  assert.equal(hasUnknownRecordCodes('Observation OBS-2026-001 is open.', 'Observation OBS-2026-001 is open.'), false)
  assert.equal(hasUnknownRecordCodes('Observation OBS-2026-999 is open.', 'Observation OBS-2026-001 is open.'), true)
  assert.equal(hasUnknownRecordCodes('Permit PTW-2026-777 is active.', 'Permit PTW-2026-001 is active.'), true)
  assert.equal(hasUnknownRecordCodes('Aligned to ISO-45001 and ANSI-Z359.', 'Permit PTW-2026-001 is active.'), false)
})

test('DeepSeek Flash only rephrases verified Biggie answers, skips proposals and falls back honestly', async () => {
  mockDeepSeek.mode = 'normal'
  mockDeepSeek.requests.length = 0
  mockDeepSeek.counter = 0

  const brief = await api(deepseekServer.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: "Give me today's briefing", language: 'en' } })
  assert.equal(brief.status, 200)
  assert.equal(brief.data.reply.meta.provider, 'deepseek')
  assert.equal(brief.data.reply.meta.model, 'deepseek-flash-mock')
  assert.match(brief.data.reply.content, /^DeepSeek Flash briefing: Metro Rail Depot verified from local records/)
  assert.equal(JSON.stringify(brief.data).includes(DEEPSEEK_TEST_KEY), false)
  assert.equal(mockDeepSeek.requests.length, 1)

  const firstRequest = mockDeepSeek.requests[0]
  assert.equal(firstRequest.url, '/chat/completions')
  assert.equal(firstRequest.method, 'POST')
  assert.equal(firstRequest.authorization, `Bearer ${DEEPSEEK_TEST_KEY}`)
  assert.equal(firstRequest.body.model, 'deepseek-flash')
  assert.deepEqual(firstRequest.body.thinking, { type: 'disabled' })
  assert.equal(firstRequest.body.stream, false)
  const systemText = firstRequest.body.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n')
  assert.match(systemText, /You are Biggie/)
  assert.match(systemText, /Never invent a record/)
  assert.match(systemText, /VERIFIED LIVE CONTEXT/)
  assert.match(systemText, /Metro Rail Depot/)
  assert.deepEqual(firstRequest.body.messages.at(-1), { role: 'user', content: "Give me today's briefing" })
  assert.equal(firstRequest.body.messages.some((message) => message.role === 'assistant'), false)

  // Follow-up turns carry earlier conversation turns to the proxy.
  const followUp = await api(deepseekServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId: 'PR-2026-001',
    body: { message: 'How many observations are open?', language: 'en', conversationId: brief.data.conversation.id },
  })
  assert.equal(followUp.status, 200)
  assert.equal(followUp.data.reply.meta.provider, 'deepseek')
  assert.equal(mockDeepSeek.requests.length, 2)
  const followUpMessages = mockDeepSeek.requests[1].body.messages
  assert.ok(followUpMessages.some((message) => message.role === 'user' && message.content === "Give me today's briefing"))
  assert.ok(followUpMessages.some((message) => message.role === 'assistant' && /^DeepSeek Flash briefing: Metro Rail Depot/.test(message.content)))
  assert.deepEqual(followUpMessages.at(-1), { role: 'user', content: 'How many observations are open?' })

  // Record proposals are deterministic and never leave the server for an external model.
  const beforeProposalCalls = mockDeepSeek.requests.length
  const proposal = await api(deepseekServer.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: 'Create an observation: Missing edge protection at Block C level 3' } })
  assert.equal(proposal.status, 200)
  assert.equal(proposal.data.reply.meta.provider, 'local')
  assert.equal(proposal.data.reply.meta.model, 'local-deterministic')
  assert.equal(proposal.data.reply.meta.proposal.kind, 'create_record')
  assert.equal(mockDeepSeek.requests.length, beforeProposalCalls)

  // A reply that invents a record reference outside the verified answer is rejected, keeping the deterministic answer.
  mockDeepSeek.mode = 'unknown-code'
  const invented = await api(deepseekServer.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: "Give me today's briefing", language: 'en' } })
  assert.equal(invented.status, 200)
  assert.equal(invented.data.reply.meta.provider, 'local')
  assert.equal(invented.data.reply.meta.model, 'local-deterministic')
  assert.equal(invented.data.reply.content.includes('OBS-2026-999'), false)
  assert.match(invented.data.reply.content, /Metro Rail Depot/)
  assert.equal(mockDeepSeek.requests.length, beforeProposalCalls + 1)

  // An upstream error keeps the local deterministic answer.
  mockDeepSeek.mode = 'error'
  const failed = await api(deepseekServer.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', body: { message: "Give me today's briefing", language: 'en' } })
  assert.equal(failed.status, 200)
  assert.equal(failed.data.reply.meta.provider, 'local')
  assert.equal(failed.data.reply.meta.model, 'local-deterministic')
  assert.match(failed.data.reply.content, /Metro Rail Depot/)
  mockDeepSeek.mode = 'normal'
})

test('notifications, audit trail, system info and settings work end to end', async () => {
  const notifications = await api(main.baseUrl, '/api/notifications', { projectId: 'PR-2026-001' })
  assert.equal(notifications.status, 200)
  assert.ok(notifications.data.notifications.length > 0)
  const unreadBefore = notifications.data.notifications.filter((item) => !item.read).length
  assert.ok(unreadBefore > 0)

  const readAll = await api(main.baseUrl, '/api/notifications/read', { method: 'POST', projectId: 'PR-2026-001', body: {} })
  assert.equal(readAll.status, 200)
  assert.equal(readAll.data.notifications.filter((item) => !item.read).length, 0)

  const audit = await api(main.baseUrl, '/api/audit', { projectId: 'PR-2026-001' })
  assert.equal(audit.status, 200)
  assert.ok(audit.data.events.length >= 3)
  assert.ok(audit.data.gateEvents.length >= 7)
  assert.ok(audit.data.gateEvents.some((event) => event.code === 'UNKNOWN-8841' && event.result === 'Denied'))

  const system = await api(main.baseUrl, '/api/system', { projectId: 'PR-2026-001' })
  assert.equal(system.status, 200)
  assert.equal(system.data.status, 'operational')
  assert.equal(system.data.stats.projects, 3)
  assert.ok(system.data.database.fileSizeBytes > 0)
  assert.equal(system.data.checks.length, 5)
  assert.equal(system.data.storage.driver, 'sqlite')
  assert.equal(system.data.storage.cloud, false)
  assert.match(system.data.checks.find((check) => check.name === 'Document storage').detail, /Local SQLite BLOB storage/)

  const settings = await api(main.baseUrl, '/api/settings', { projectId: 'PR-2026-001' })
  assert.equal(settings.status, 200)
  assert.equal(settings.data.settings.orgName, 'SANTRA Infra Projects')

  const updated = await api(main.baseUrl, '/api/settings', { method: 'PATCH', projectId: 'PR-2026-001', body: { orgName: 'SANTRA HTTP Test Org', unknownKey: 'ignored' } })
  assert.equal(updated.status, 200)
  assert.equal(updated.data.settings.orgName, 'SANTRA HTTP Test Org')

  const unsupported = await api(main.baseUrl, '/api/settings', { method: 'PATCH', projectId: 'PR-2026-001', body: { unknownKey: 'ignored' } })
  assert.equal(unsupported.status, 400)

  const notFound = await api(main.baseUrl, '/api/nope', { projectId: 'PR-2026-001' })
  assert.equal(notFound.status, 404)
})

test('role and project scoping lock down a gate operator', async () => {
  const context = await api(restricted.baseUrl, '/api/context', { projectId: 'PR-2026-001' })
  assert.equal(context.status, 200)
  assert.equal(context.data.role, 'gate_operator')
  assert.equal(context.data.actorId, 'gate.http-test')
  assert.deepEqual(context.data.projects.map((project) => project.id), ['PR-2026-001'])

  const outOfScope = await api(restricted.baseUrl, '/api/context', { projectId: 'PR-2026-014' })
  assert.equal(outOfScope.status, 403)

  const gate = await api(restricted.baseUrl, '/api/gate', { projectId: 'PR-2026-001' })
  assert.equal(gate.status, 200)
  assert.equal(gate.data.canOperate, true)

  const settingsWrite = await api(restricted.baseUrl, '/api/settings', { method: 'PATCH', projectId: 'PR-2026-001', body: { orgName: 'Not allowed' } })
  assert.equal(settingsWrite.status, 403)

  const settingsRead = await api(restricted.baseUrl, '/api/settings', { projectId: 'PR-2026-001' })
  assert.equal(settingsRead.status, 200)

  const createRecord = await api(restricted.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001',
    body: { module: 'Observations', type: 'observation', name: 'Gate operator should not create', code: 'OBS-DENIED-001', owner: 'gate.http-test', status: 'Open', date: '2026-12-17' },
  })
  assert.equal(createRecord.status, 403)

  // Gate operators can still operate the gate.
  const entry = await api(restricted.baseUrl, '/api/gate/action', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'WRK-08421', direction: 'OUT', gate: 'North Gate' } })
  assert.equal(entry.status, 200)
  assert.equal(entry.data.ok, true)

  // A credential that only exists outside this operator's project scope is not visible.
  const otherProjectScan = await api(restricted.baseUrl, '/api/gate/scan', { method: 'POST', projectId: 'PR-2026-001', body: { code: 'WRK-NORTH-001' } })
  assert.equal(otherProjectScan.status, 200)
  assert.equal(otherProjectScan.data.found, false)
  assert.equal(otherProjectScan.data.kind, 'unknown')
})

test('register catalog drives per-register validation and server numbering over HTTP', async () => {
  const catalog = await api(main.baseUrl, '/api/registers')
  assert.equal(catalog.status, 200)
  assert.equal(catalog.data.registers.toolbox_talk.prefix, 'TBT')
  assert.ok(catalog.data.registers.toolbox_talk.fields.some((field) => field.key === 'topic' && field.required))
  assert.equal(catalog.data.registers.toolbox_talk.fields.some((field) => field.key === 'trade'), false)

  const invalid = await api(main.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001',
    body: { module: 'Toolbox Talks', type: 'toolbox_talk', name: 'Missing details', owner: 'Meera S.', status: 'Scheduled', date: '2026-12-20' },
  })
  assert.equal(invalid.status, 400)
  assert.ok(invalid.data.details.some((issue) => /Topic is required/.test(issue)))

  const created = await api(main.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001',
    body: { module: 'Toolbox Talks', type: 'toolbox_talk', name: 'Live traffic briefing', owner: 'Meera S.', status: 'Scheduled', date: '2026-12-20', meta: { topic: 'Live traffic', presenter: 'Meera S.', attendees: 18 } },
  })
  assert.equal(created.status, 201)
  assert.equal(created.data.record.code, `TBT-${new Date().getUTCFullYear()}-001`)
  assert.equal(created.data.record.meta.attendees, 18)
  const fetched = await api(main.baseUrl, `/api/records/${created.data.record.id}`, { projectId: 'PR-2026-001' })
  assert.deepEqual(fetched.data.record.workflowActions.map((action) => action.action), ['start_work'])
})

test('WhatsApp Centre reports missing credentials honestly and never fakes a send', async () => {
  const status = await api(main.baseUrl, '/api/whatsapp/status', { projectId: 'PR-2026-001' })
  assert.equal(status.status, 200)
  assert.equal(status.data.configured, false)
  assert.equal(status.data.mode, 'unconfigured')
  assert.ok(status.data.missing.includes('WHATSAPP_ACCESS_TOKEN'))
  assert.ok(status.data.missing.includes('WHATSAPP_PHONE_NUMBER_ID'))
  assert.equal(status.data.webhookPath, '/api/whatsapp/webhook')
  assert.equal(status.data.webhookVerifyTokenSet, false)
  assert.equal(status.data.appSecretSet, false)
  assert.equal(status.data.canSend, true)
  assert.ok(Array.isArray(status.data.messages))

  const badPhone = await api(main.baseUrl, '/api/whatsapp/send', { method: 'POST', projectId: 'PR-2026-001', body: { to: 'not-a-number', message: 'Safety bulletin' } })
  assert.equal(badPhone.status, 400)

  const emptyMessage = await api(main.baseUrl, '/api/whatsapp/send', { method: 'POST', projectId: 'PR-2026-001', body: { to: '+91 98765 43210', message: '   ' } })
  assert.equal(emptyMessage.status, 400)

  const blocked = await api(main.baseUrl, '/api/whatsapp/send', { method: 'POST', projectId: 'PR-2026-001', body: { to: '+91 98765 43210', message: 'Safety bulletin' } })
  assert.equal(blocked.status, 503)
  assert.equal(blocked.data.code, 'WHATSAPP_NOT_CONFIGURED')
  assert.ok(blocked.data.missing.includes('WHATSAPP_ACCESS_TOKEN'))
  assert.match(blocked.data.error, /not configured/i)

  const webhookGet = await api(main.baseUrl, '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=anything&hub.challenge=abc')
  assert.equal(webhookGet.status, 503)

  const webhookPost = await api(main.baseUrl, '/api/whatsapp/webhook', { method: 'POST', body: { entry: [] } })
  assert.equal(webhookPost.status, 503)
  assert.equal(webhookPost.data.code, 'WHATSAPP_APP_SECRET_MISSING')

  const afterAttempt = await api(main.baseUrl, '/api/whatsapp/status', { projectId: 'PR-2026-001' })
  const failed = afterAttempt.data.messages.find((message) => message.status === 'failed' && message.direction === 'outbound')
  assert.ok(failed, 'a refused send must be logged as failed, not sent')
  assert.match(failed.detail, /not configured/i)

  // Restricted gate operator may still open WhatsApp Centre, but only sees their own message log.
  const restrictedStatus = await api(restricted.baseUrl, '/api/whatsapp/status', { projectId: 'PR-2026-001' })
  assert.equal(restrictedStatus.status, 200)
  assert.equal(restrictedStatus.data.canSend, true)
  assert.equal(restrictedStatus.data.messages.some((message) => message.status === 'failed'), false)
})

test('configured WhatsApp Cloud API verifies webhooks, answers from authorized records, creates records and deduplicates retries', async () => {
  const status = await api(whatsappServer.baseUrl, '/api/whatsapp/status', { projectId: 'PR-2026-001' })
  assert.equal(status.status, 200)
  assert.equal(status.data.configured, true)
  assert.equal(status.data.mode, 'cloud-api')
  assert.equal(status.data.authorizedSenders, 2)
  assert.equal(status.data.webhookVerifyTokenSet, true)
  assert.equal(status.data.appSecretSet, true)

  const verifyOk = await api(whatsappServer.baseUrl, '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-secret&hub.challenge=ping-42')
  assert.equal(verifyOk.status, 200)
  assert.equal(verifyOk.data, 'ping-42')
  const verifyBad = await api(whatsappServer.baseUrl, '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=ping-42')
  assert.equal(verifyBad.status, 403)

  const beforeBadSig = mockGraph.requests.length
  const badSig = await postWhatsAppWebhook(whatsappServer.baseUrl, [{ from: '919876543210', id: 'wamid.badsig', text: 'Show observation register' }], { signature: `sha256=${'0'.repeat(64)}` })
  assert.equal(badSig.status, 401)
  assert.equal(badSig.data.code, 'WHATSAPP_SIGNATURE_INVALID')
  await delay(150)
  assert.equal(mockGraph.requests.length, beforeBadSig, 'a rejected webhook must not trigger any Graph call')

  // The status reports the rule-based mode when no AI model is configured.
  assert.equal(status.data.agent.enabled, false)
  assert.equal(status.data.agent.provider, 'rules')
  assert.equal(status.data.publicWebhookUrl, null)

  // Authorized safety officer asks about the observation register. Meta gets its 200 at once; the reply follows.
  const beforeQuestion = graphTexts().length
  const first = await postWhatsAppWebhook(whatsappServer.baseUrl, [{ from: '919876543210', id: 'wamid.q1', text: 'Show observation register' }])
  assert.equal(first.status, 200)
  assert.equal(first.data.processed, 1)
  assert.equal(first.data.duplicates, 0)
  const questionReply = await waitForGraphTexts(beforeQuestion + 1)
  assert.equal(questionReply.method, 'POST')
  assert.equal(questionReply.url, '/v21.0/1234567890/messages')
  assert.equal(questionReply.authorization, 'Bearer test-access-token')
  assert.equal(questionReply.body.messaging_product, 'whatsapp')
  assert.equal(questionReply.body.to, '919876543210')
  assert.equal(questionReply.body.type, 'text')
  assert.match(questionReply.body.text.body, /SANTRA · Metro Rail Depot · Meera \(WhatsApp\)/)
  assert.match(questionReply.body.text.body, /Observation — live records for Metro Rail Depot/)
  assert.match(questionReply.body.text.body, /OBS-2026-\d+/)
  assert.equal(/WRK-\d|INC-\d|Visitor/i.test(questionReply.body.text.body), false, 'safety officer reply must not contain register types outside their permission')
  // The inbound message is marked read with a typing indicator while the reply is prepared.
  assert.ok(mockGraph.requests.some((request) => request.body?.status === 'read' && request.body?.message_id === 'wamid.q1' && request.body?.typing_indicator?.type === 'text'))

  // Meta retries the same message id: duplicate protection prevents a second reply.
  const retry = await postWhatsAppWebhook(whatsappServer.baseUrl, [{ from: '919876543210', id: 'wamid.q1', text: 'Show observation register' }])
  assert.equal(retry.status, 200)
  assert.equal(retry.data.processed, 0)
  assert.equal(retry.data.duplicates, 1)
  await delay(150)
  assert.equal(graphTexts().length, beforeQuestion + 1)

  // Unknown sender is refused and receives no record data.
  const unknownReply = await askWhatsApp(whatsappServer.baseUrl, RULES_PHONE_ID, { from: '919999999999', id: 'wamid.unknown', text: 'Show observation register' })
  assert.match(unknownReply, /not authorised to use SANTRA/i)
  assert.equal(/OBS-2026-\d+/.test(unknownReply), false)

  // Gate operator asking for incidents is refused (cross-department isolation).
  const crossReply = await askWhatsApp(whatsappServer.baseUrl, RULES_PHONE_ID, { from: '919000000001', id: 'wamid.cross', text: 'Show incident register' })
  assert.match(crossReply, /not authorised to view Incident records/i)
  assert.equal(/INC-2026-\d+/.test(crossReply), false)

  // Authorized WhatsApp submission creates a real, auto-numbered observation.
  const createdReply = await askWhatsApp(whatsappServer.baseUrl, RULES_PHONE_ID, { from: '919876543210', id: 'wamid.create1', text: 'create observation: WhatsApp edge protection gap | description=Guardrail missing on the east edge' })
  assert.match(createdReply, /Observation created successfully/)
  const referenceMatch = createdReply.match(/OBS-2026-\d{3}/)
  assert.ok(referenceMatch, 'reply should include the generated observation reference')
  const found = await api(whatsappServer.baseUrl, `/api/records?type=observation&q=${encodeURIComponent('WhatsApp edge protection gap')}`, { projectId: 'PR-2026-001' })
  assert.equal(found.status, 200)
  assert.equal(found.data.records.length, 1)
  assert.equal(found.data.records[0].code, referenceMatch[0])
  assert.equal(found.data.records[0].status, 'Open')
  assert.equal(found.data.records[0].description, 'Guardrail missing on the east edge')

  // Follow-up question reuses the register context from the created record.
  const followUp = await askWhatsApp(whatsappServer.baseUrl, RULES_PHONE_ID, { from: '919876543210', id: 'wamid.follow', text: 'How many are closed?' })
  assert.match(followUp, /Observation — live records for Metro Rail Depot/)
  assert.match(followUp, /Filter applied from your question: Closed/)

  // Gate operator cannot create safety observations via WhatsApp.
  const deniedCreate = await askWhatsApp(whatsappServer.baseUrl, RULES_PHONE_ID, { from: '919000000001', id: 'wamid.create-denied', text: 'create observation: Unauthorised gap | location=Gate 2' })
  assert.match(deniedCreate, /not permitted to create Observation records/i)
  const deniedRecord = await api(whatsappServer.baseUrl, '/api/records?type=observation&q=Unauthorised', { projectId: 'PR-2026-001' })
  assert.equal(deniedRecord.data.total, 0)

  // Gate operator switching to a project outside their WhatsApp scope is refused.
  const switchReply = await askWhatsApp(whatsappServer.baseUrl, RULES_PHONE_ID, { from: '919000000001', id: 'wamid.switch', text: 'project PR-2026-014' })
  assert.match(switchReply, /not assigned to your SANTRA account/i)

  // REST-triggered notification attached to a real record uses the real record content.
  const send = await api(whatsappServer.baseUrl, '/api/whatsapp/send', { method: 'POST', projectId: 'PR-2026-001', body: { to: '+91 90000 00001', recordId: found.data.records[0].id, intro: 'Observation alert' } })
  assert.equal(send.status, 200)
  assert.equal(send.data.ok, true)
  assert.equal(send.data.to, '919000000001')
  assert.equal(send.data.recordId, found.data.records[0].id)
  assert.match(send.data.preview, /Observation alert/)
  assert.match(send.data.preview, new RegExp(referenceMatch[0]))
  assert.match(send.data.preview, /WhatsApp edge protection gap/)
  assert.ok(graphTexts().at(-1).messageId.startsWith('wamid.mock-'))
  assert.match(graphTexts().at(-1).body.text.body, /Observation alert/)

  const messages = await api(whatsappServer.baseUrl, '/api/whatsapp/status', { projectId: 'PR-2026-001' })
  const outboundSent = messages.data.messages.filter((message) => message.direction === 'outbound' && message.status === 'sent')
  assert.ok(outboundSent.length >= 7, `expected at least 7 sent replies, got ${outboundSent.length}`)
  assert.ok(messages.data.messages.some((message) => message.direction === 'inbound' && message.waMessageId === 'wamid.create1'))
  assert.ok(outboundSent.some((message) => message.recordId === found.data.records[0].id))

  const audit = await api(whatsappServer.baseUrl, '/api/audit', { projectId: 'PR-2026-001' })
  assert.ok(audit.data.events.some((event) => event.action === 'whatsapp_sent'))
  assert.ok(audit.data.events.some((event) => event.action === 'whatsapp_record_created'))
})

test('WhatsApp agent talks freely, grounds answers in tools, saves drafts only after YES and falls back safely', async () => {
  const base = agentServer.baseUrl
  const status = await api(base, '/api/whatsapp/status', { projectId: 'PR-2026-001' })
  assert.equal(status.status, 200)
  assert.equal(status.data.agent.enabled, true)
  assert.equal(status.data.agent.provider, 'ollama')
  assert.equal(status.data.agent.model, 'mock-model')
  assert.equal(status.data.agent.local, true)
  assert.equal(status.data.webhookPort, agentWebhookPort)

  // The webhook-only listener answers Meta's handshake but exposes nothing else.
  const hookBase = `http://127.0.0.1:${agentWebhookPort}`
  const handshake = await api(hookBase, '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=agent-verify&hub.challenge=hello-7')
  assert.equal(handshake.status, 200)
  assert.equal(handshake.data, 'hello-7')
  assert.equal((await api(hookBase, '/api/health')).status, 404)
  assert.equal((await api(hookBase, '/api/records')).status, 404)
  const hello = await askWhatsApp(hookBase, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.hello', text: 'hi Biggie' })
  assert.match(hello, /Vanakkam! How can I help/)

  // Free-form question: the model calls a tool and answers only with what the tool returned.
  mockOllama.requests.length = 0
  const answer = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.q1', text: 'Any open observations right now?' })
  assert.match(answer, /^\*Open observations: \d+\*/, 'Markdown bold is converted to WhatsApp bold')
  assert.match(answer, /• OBS-2026-\d+/)
  const firstCall = mockOllama.requests[0].body
  assert.equal(firstCall.model, 'mock-model')
  assert.equal(firstCall.think, false)
  assert.ok(firstCall.tools.some((tool) => tool.function.name === 'draft_record'))
  assert.match(firstCall.messages[0].content, /Meera \(WhatsApp\), Safety Officer/)
  assert.match(firstCall.messages[0].content, /Metro Rail Depot \(PR-2026-001\)/)
  assert.ok(firstCall.messages.some((message) => message.role === 'user' && message.content === 'hi Biggie'), 'earlier turns are remembered')

  // Reporting a hazard prepares a draft; nothing is saved until YES.
  const draftReply = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.draft', text: 'There is a missing guardrail at Deck 4' })
  assert.match(draftReply, /^Got it, Meera\. I've prepared this for you/)
  assert.ok(mockOllama.requests.at(-1).body.format, 'the report was extracted with a constrained JSON call')
  assert.match(draftReply, /\*New Observation — not saved yet\*/)
  assert.match(draftReply, /Priority: High/)
  assert.match(draftReply, /Reply \*YES\* to save/)
  const query = `/api/records?type=observation&q=${encodeURIComponent('Missing guardrail at Deck 4')}`
  assert.equal((await api(base, query, { projectId: 'PR-2026-001' })).data.total, 0)

  const callsBeforeYes = mockOllama.requests.length
  const saved = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.yes', text: 'Yes' })
  assert.match(saved, /Observation saved\* — OBS-2026-\d{3}/)
  assert.equal(mockOllama.requests.length, callsBeforeYes, 'the YES is handled by the server, not the model')
  const created = await api(base, query, { projectId: 'PR-2026-001' })
  assert.equal(created.data.total, 1)
  assert.equal(created.data.records[0].priority, 'High')
  assert.equal(created.data.records[0].location, 'Deck 4')
  assert.equal(created.data.records[0].status, 'Open')
  assert.ok(saved.includes(created.data.records[0].code))

  // A second YES has nothing to confirm and creates nothing.
  await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.yes2', text: 'yes' })
  assert.equal((await api(base, query, { projectId: 'PR-2026-001' })).data.total, 1)

  // NO cancels a draft.
  await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.draft2', text: 'Another guardrail is missing' })
  const cancelled = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.no', text: 'no' })
  assert.match(cancelled, /Cancelled — nothing was saved/)
  assert.equal((await api(base, query, { projectId: 'PR-2026-001' })).data.total, 1)

  // Natural "create …" sentences go to the agent; the explicit command syntax still saves directly.
  const natural = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.natural', text: 'create an observation about loose cables' })
  assert.equal(/created successfully/.test(natural), false)
  const explicit = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.explicit', text: 'create observation: Agent explicit command | description=Typed with the colon syntax' })
  assert.match(explicit, /Observation created successfully/)

  // Tools enforce the sender's role: a gate operator gets no incident data.
  const gateReply = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919000000001', id: 'wamid.agent.gate', text: 'Show me incidents' })
  assert.match(gateReply, /Incident records are not available to a Security & Gate Officer/)
  assert.equal(/INC-2026-\d+/.test(gateReply), false)

  // Status changes are prepared by SANTRA itself (no model call) and applied only after YES.
  const beforeStatus = mockOllama.requests.length
  const statusCard = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.status', text: 'start work on NCR-2026-018' })
  assert.match(statusCard, /\*Status change — not applied yet\*/)
  assert.match(statusCard, /Open → In progress/)
  const statusDone = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.status-yes', text: 'yes' })
  assert.match(statusDone, /✅ \*NCR-2026-018 updated\*/)
  assert.equal(mockOllama.requests.length, beforeStatus, 'no model call for a status change')
  // A step that needs a reason asks for it; a bare YES is not taken as confirmation.
  const why = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.reason', text: 'complete NCR-2026-014' })
  assert.match(why, /What's the reason for moving NCR-2026-014/)
  const notYet = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.reason-yes', text: 'yes' })
  assert.match(notYet, /slightly longer reason/)
  const reasoned = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.reason-text', text: 'Cube retest passed at 32 MPa' })
  assert.match(reasoned, /Reason: Cube retest passed at 32 MPa/)
  const completed = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.reason-confirm', text: 'yes' })
  assert.match(completed, /✅ \*NCR-2026-014 updated\*/)

  // A reply that claims something was saved without a confirmed draft is replaced by the rule-based answer.
  mockOllama.mode = 'claim'
  const claimed = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.claim', text: 'hello Biggie' })
  assert.equal(/I have logged it/.test(claimed), false)
  mockOllama.mode = 'normal'

  // An invented record reference is caught and replaced by the rule-based answer.
  mockOllama.mode = 'hallucinate'
  const guarded = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.halluc', text: 'Which open observations are worst?' })
  assert.equal(guarded.includes('OBS-2026-999'), false)
  assert.match(guarded, /SANTRA · Metro Rail Depot · Meera \(WhatsApp\)/)

  // If the model is down the sender still gets a reply.
  mockOllama.mode = 'error'
  const fallback = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.down', text: 'open observations please' })
  assert.match(fallback, /SANTRA · Metro Rail Depot · Meera \(WhatsApp\)/)
  mockOllama.mode = 'normal'

  // "reset" forgets the conversation.
  const reset = await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.reset', text: 'reset' })
  assert.match(reset, /Fresh start, Meera/)
  mockOllama.requests.length = 0
  await askWhatsApp(base, AGENT_PHONE_ID, { from: '919876543210', id: 'wamid.agent.after-reset', text: 'hello again' })
  assert.deepEqual(mockOllama.requests[0].body.messages.slice(1).map((message) => message.content), ['hello again'])

  const audit = await api(base, '/api/audit', { projectId: 'PR-2026-001' })
  assert.ok(audit.data.events.some((event) => event.action === 'whatsapp_agent_reply'))
  assert.ok(audit.data.events.some((event) => event.action === 'whatsapp_record_created'))
})

test('department logins, role scoping, user administration and session lifecycle are enforced end to end', async () => {
  const anonymous = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001' })
  assert.equal(anonymous.status, 401)
  assert.equal(anonymous.data.code, 'AUTH_REQUIRED')

  const meAnon = await api(authServer.baseUrl, '/api/auth/me')
  assert.equal(meAnon.status, 200)
  assert.equal(meAnon.data.user, null)
  assert.equal(meAnon.data.authRequired, true)
  assert.equal(meAnon.data.authMode, 'anonymous')

  const demos = await api(authServer.baseUrl, '/api/auth/demo-accounts')
  assert.equal(demos.status, 200)
  assert.equal(demos.data.visible, true)
  assert.equal(demos.data.signIn, false, 'the sign-in page lists demo accounts only on a public demo')
  assert.equal(demos.data.accounts.length, 9)
  assert.deepEqual(new Set(demos.data.accounts.map((account) => account.department)), new Set(['administration', 'safety', 'hr', 'engineering', 'quality', 'security', 'procurement', 'operations']))
  assert.ok(demos.data.accounts.every((account) => account.password === DEMO_PASSWORD))

  const wrongPassword = await loginAs(authServer.baseUrl, 'safety.manager', 'wrong-password')
  assert.equal(wrongPassword.status, 401)
  const missingFields = await api(authServer.baseUrl, '/api/auth/login', { method: 'POST', body: { username: 'safety.manager' } })
  assert.equal(missingFields.status, 400)

  // Safety manager session.
  const safetyLogin = await loginAs(authServer.baseUrl, 'safety.manager')
  assert.equal(safetyLogin.status, 200)
  assert.equal(safetyLogin.data.user.role, 'safety_manager')
  assert.equal(safetyLogin.data.user.department, 'safety')
  assert.equal(safetyLogin.data.user.roleLabel, 'Safety Manager')
  assert.ok(safetyLogin.data.token.length >= 32)
  const safetyCookie = safetyLogin.headers.get('set-cookie') ?? ''
  assert.match(safetyCookie, /sentrava_session=/)
  assert.match(safetyCookie, /HttpOnly/i)
  const safetyToken = safetyLogin.data.token

  const safetyContext = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: bearer(safetyToken) })
  assert.equal(safetyContext.status, 200)
  assert.equal(safetyContext.data.authMode, 'session')
  assert.equal(safetyContext.data.role, 'safety_manager')
  assert.equal(safetyContext.data.actorId, 'safety.manager')
  assert.equal(safetyContext.data.user.username, 'safety.manager')
  assert.equal(safetyContext.data.department, 'safety')
  assert.deepEqual(safetyContext.data.projects.map((project) => project.id), ['PR-2026-001', 'PR-2026-014'])
  assert.deepEqual(safetyContext.data.departments, ['safety'])
  assert.equal(safetyContext.data.canManageUsers, false)

  // Cookie session works the same as a bearer token.
  const cookieContext = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: { cookie: safetyCookie.split(';')[0] } })
  assert.equal(cookieContext.status, 200)
  assert.equal(cookieContext.data.role, 'safety_manager')

  const safetyOutOfScope = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-021', headers: bearer(safetyToken) })
  assert.equal(safetyOutOfScope.status, 403)

  const workersDenied = await api(authServer.baseUrl, '/api/records?type=worker&limit=100', { projectId: 'PR-2026-001', headers: bearer(safetyToken) })
  assert.equal(workersDenied.status, 403)
  const workerSearchDenied = await api(authServer.baseUrl, '/api/records?q=WRK-08421', { projectId: 'PR-2026-001', headers: bearer(safetyToken) })
  assert.equal(workerSearchDenied.status, 200)
  assert.equal(workerSearchDenied.data.records.some((record) => record.type === 'worker'), false)

  const safetyRecords = await api(authServer.baseUrl, '/api/records?limit=100', { projectId: 'PR-2026-001', headers: bearer(safetyToken) })
  assert.equal(safetyRecords.status, 200)
  assert.ok(safetyRecords.data.records.length > 0)
  const allowedForSafety = safetyRecords.data.records.map((record) => record.type)
  assert.ok(allowedForSafety.includes('incident') || allowedForSafety.includes('observation'))
  assert.equal(allowedForSafety.includes('worker'), false)
  assert.equal(allowedForSafety.includes('visitor'), false)
  assert.equal(allowedForSafety.includes('leave'), false)

  const safetyWorkerCreate = await api(authServer.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001', headers: bearer(safetyToken),
    body: { module: 'Workforce', type: 'worker', name: 'Not allowed', code: 'WRK-DENY-001', owner: 'safety.manager', status: 'Draft', date: '2026-12-20' },
  })
  assert.equal(safetyWorkerCreate.status, 403)

  const safetyObservation = await api(authServer.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001', headers: bearer(safetyToken),
    body: { module: 'Observations', type: 'observation', name: 'Session-created edge protection gap', owner: 'David Raj', status: 'Open', date: '2026-12-18', priority: 'High', location: 'Block A', description: 'Created by the safety manager session.' },
  })
  assert.equal(safetyObservation.status, 201)
  assert.match(safetyObservation.data.record.code, /^OBS-2026-\d{3}$/)

  // Department dashboard is scoped to the safety department only.
  const safetySummary = await api(authServer.baseUrl, '/api/departments/summary', { projectId: 'PR-2026-001', headers: bearer(safetyToken) })
  assert.equal(safetySummary.status, 200)
  assert.equal(safetySummary.data.departments.length, 1)
  assert.equal(safetySummary.data.departments[0].id, 'safety')
  assert.equal(safetySummary.data.departments[0].totals.registers, 25)
  assert.ok(safetySummary.data.departments[0].registers.some((register) => register.type === 'observation' && register.total >= 1))
  assert.ok(Array.isArray(safetySummary.data.departments[0].activity))
  const safetyHrSummary = await api(authServer.baseUrl, '/api/departments/summary?department=hr', { projectId: 'PR-2026-001', headers: bearer(safetyToken) })
  assert.equal(safetyHrSummary.status, 403)

  // AI answers use only the safety manager's visible registers.
  const aiDenied = await api(authServer.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', headers: bearer(safetyToken), body: { message: 'Show attendance register', focusType: 'worker' } })
  assert.equal(aiDenied.status, 403)
  const aiScoped = await api(authServer.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', headers: bearer(safetyToken), body: { message: 'How many are open?', focusType: 'observation' } })
  assert.equal(aiScoped.status, 200)
  assert.equal(aiScoped.data.reply.meta.focusType, 'observation')
  assert.match(aiScoped.data.reply.content, /Observation — live records for Metro Rail Depot/)
  assert.match(aiScoped.data.reply.content, /Session-created edge protection gap/)
  const aiWorkforce = await api(authServer.baseUrl, '/api/ai/chat', { method: 'POST', projectId: 'PR-2026-001', headers: bearer(safetyToken), body: { message: 'Who is on site? Show workers and their phone numbers' } })
  assert.equal(aiWorkforce.status, 200)
  assert.equal(/WRK-\d{4}/.test(aiWorkforce.data.reply.content), false)

  // Gate data is minimised for non-gate roles: aggregate occupancy and gate list only, no rosters or events, and scanning is blocked.
  const safetyGate = await api(authServer.baseUrl, '/api/gate', { projectId: 'PR-2026-001', headers: bearer(safetyToken) })
  assert.equal(safetyGate.status, 200)
  assert.equal(safetyGate.data.canOperate, false)
  assert.ok(safetyGate.data.gateLocations.length > 0)
  assert.equal(safetyGate.data.workers.length, 0)
  assert.equal(safetyGate.data.visitors.length, 0)
  assert.equal(safetyGate.data.events.length, 0)
  assert.ok(safetyGate.data.pendingList.every((item) => !['worker', 'visitor', 'vehicle', 'access', 'material'].includes(item.type)))
  const safetyScan = await api(authServer.baseUrl, '/api/gate/scan', { method: 'POST', projectId: 'PR-2026-001', headers: bearer(safetyToken), body: { code: 'WRK-08421' } })
  assert.equal(safetyScan.status, 403)

  // Workforce / HR manager session.
  const hrLogin = await loginAs(authServer.baseUrl, 'hr.manager')
  assert.equal(hrLogin.status, 200)
  const hrToken = hrLogin.data.token
  const hrContext = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: bearer(hrToken) })
  assert.equal(hrContext.data.role, 'workforce_admin')
  assert.equal(hrContext.data.department, 'hr')
  assert.equal(hrContext.data.projects.length, 3)
  // HR may view workers, so the workforce roster is available for its reports — but gate events stay private.
  const hrGate = await api(authServer.baseUrl, '/api/gate', { projectId: 'PR-2026-001', headers: bearer(hrToken) })
  assert.equal(hrGate.status, 200)
  assert.equal(hrGate.data.canOperate, false)
  assert.ok(hrGate.data.workers.length > 0)
  assert.ok(hrGate.data.insideWorkerList.every((worker) => worker.status === 'Inside'))
  assert.equal(hrGate.data.visitors.length, 0)
  assert.equal(hrGate.data.events.length, 0)
  const hrIncidentDenied = await api(authServer.baseUrl, '/api/records?type=incident', { projectId: 'PR-2026-001', headers: bearer(hrToken) })
  assert.equal(hrIncidentDenied.status, 403)
  const hrWorkers = await api(authServer.baseUrl, '/api/records?type=worker&limit=100', { projectId: 'PR-2026-001', headers: bearer(hrToken) })
  assert.equal(hrWorkers.status, 200)
  assert.ok(hrWorkers.data.records.length > 0)
  assert.ok(hrWorkers.data.records.every((record) => record.type === 'worker'))
  const hrAll = await api(authServer.baseUrl, '/api/records?limit=100', { projectId: 'PR-2026-001', headers: bearer(hrToken) })
  assert.equal(hrAll.data.records.some((record) => record.type === 'incident'), false)
  assert.equal(hrAll.data.records.some((record) => record.type === 'permit'), false)

  const leaveInvalid = await api(authServer.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001', headers: bearer(hrToken),
    body: { module: 'Leave', type: 'leave', name: 'Murugan casual leave', owner: 'Kavya M.', status: 'Pending', date: '2026-12-22' },
  })
  assert.equal(leaveInvalid.status, 400)
  assert.ok(leaveInvalid.data.details.some((issue) => /Employee is required/.test(issue)))
  assert.ok(leaveInvalid.data.details.some((issue) => /Leave type is required/.test(issue)))
  const leaveCreated = await api(authServer.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001', headers: bearer(hrToken),
    body: { module: 'Leave', type: 'leave', name: 'Murugan casual leave', owner: 'Kavya M.', status: 'Pending', date: '2026-12-22', meta: { employee: 'Murugan S.', leaveType: 'Casual', days: 2 } },
  })
  assert.equal(leaveCreated.status, 201)
  assert.equal(leaveCreated.data.record.code, 'LV-2026-001')
  assert.equal(leaveCreated.data.record.meta.employee, 'Murugan S.')
  const hrIncidentCreate = await api(authServer.baseUrl, '/api/records', {
    method: 'POST', projectId: 'PR-2026-001', headers: bearer(hrToken),
    body: { module: 'Incidents', type: 'incident', name: 'HR cannot create incident', owner: 'Kavya M.', status: 'Open', date: '2026-12-18' },
  })
  assert.equal(hrIncidentCreate.status, 403)

  const hrSummary = await api(authServer.baseUrl, '/api/departments/summary', { projectId: 'PR-2026-001', headers: bearer(hrToken) })
  assert.equal(hrSummary.status, 200)
  assert.equal(hrSummary.data.departments.length, 1)
  assert.equal(hrSummary.data.departments[0].id, 'hr')
  assert.equal(hrSummary.data.departments[0].totals.registers, 8)
  assert.ok(hrSummary.data.departments[0].registers.some((register) => register.type === 'leave' && register.total >= 1))
  const hrSafetySummary = await api(authServer.baseUrl, '/api/departments/summary?department=safety', { projectId: 'PR-2026-001', headers: bearer(hrToken) })
  assert.equal(hrSafetySummary.status, 403)

  // Security / gate operator session.
  const securityLogin = await loginAs(authServer.baseUrl, 'security.officer')
  assert.equal(securityLogin.status, 200)
  const securityToken = securityLogin.data.token
  const securityContext = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: bearer(securityToken) })
  assert.equal(securityContext.status, 200)
  assert.equal(securityContext.data.role, 'gate_operator')
  assert.equal(securityContext.data.department, 'security')
  assert.equal(securityContext.data.canUseGate, true)
  assert.deepEqual(securityContext.data.projects.map((project) => project.id), ['PR-2026-001'])
  const securityOutOfScope = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-014', headers: bearer(securityToken) })
  assert.equal(securityOutOfScope.status, 403)
  const securityObservationDenied = await api(authServer.baseUrl, '/api/records?type=observation', { projectId: 'PR-2026-001', headers: bearer(securityToken) })
  assert.equal(securityObservationDenied.status, 403)
  const securityVisitors = await api(authServer.baseUrl, '/api/records?type=visitor', { projectId: 'PR-2026-001', headers: bearer(securityToken) })
  assert.equal(securityVisitors.status, 200)
  assert.ok(securityVisitors.data.records.every((record) => record.type === 'visitor'))
  const securityGate = await api(authServer.baseUrl, '/api/gate', { projectId: 'PR-2026-001', headers: bearer(securityToken) })
  assert.equal(securityGate.status, 200)
  assert.equal(securityGate.data.canOperate, true)
  const securitySummary = await api(authServer.baseUrl, '/api/departments/summary', { projectId: 'PR-2026-001', headers: bearer(securityToken) })
  assert.equal(securitySummary.data.departments.length, 1)
  assert.equal(securitySummary.data.departments[0].id, 'security')
  assert.equal(securitySummary.data.departments[0].totals.registers, 5)
  const securityAudit = await api(authServer.baseUrl, '/api/audit', { projectId: 'PR-2026-001', headers: bearer(securityToken) })
  assert.equal(securityAudit.status, 200)
  assert.ok(securityAudit.data.gateEvents.length >= 1)
  assert.equal(securityAudit.data.events.some((event) => ['observation', 'permit', 'incident'].includes(event.recordType)), false)
  const securityWhatsApp = await api(authServer.baseUrl, '/api/whatsapp/status', { projectId: 'PR-2026-001', headers: bearer(securityToken) })
  assert.equal(securityWhatsApp.status, 200)
  assert.equal(securityWhatsApp.data.canSend, true)

  // Every seeded department role signs in and sees its own department summary.
  const roleExpectations = [
    ['admin', 'org_admin', 8],
    ['safety.officer', 'safety_officer', 1],
    ['engineering.manager', 'engineering_manager', 2],
    ['quality.manager', 'quality_manager', 1],
    ['procurement.manager', 'procurement_manager', 1],
  ]
  const sessions = {}
  for (const [username, role, departmentCount] of roleExpectations) {
    const login = await loginAs(authServer.baseUrl, username)
    assert.equal(login.status, 200, `${username} should sign in`)
    assert.equal(login.data.user.role, role)
    sessions[role] = login.data.token
    const summary = await api(authServer.baseUrl, '/api/departments/summary', { projectId: 'PR-2026-001', headers: bearer(login.data.token) })
    assert.equal(summary.status, 200, `${username} department summary`)
    assert.equal(summary.data.departments.length, departmentCount, `${username} department scope`)
    assert.ok(summary.data.departments.every((department) => department.totals.registers > 0))
  }
  const orgAdminSummary = await api(authServer.baseUrl, '/api/departments/summary', { projectId: 'PR-2026-001', headers: bearer(sessions.org_admin) })
  assert.deepEqual(orgAdminSummary.data.departments.map((department) => department.id), ['safety', 'hr', 'engineering', 'mep', 'quality', 'administration', 'security', 'procurement'])
  const engineeringDepartments = await api(authServer.baseUrl, '/api/departments', { headers: bearer(sessions.engineering_manager) })
  assert.deepEqual(engineeringDepartments.data.myDepartments, ['engineering', 'mep'])
  const engineeringPermitDenied = await api(authServer.baseUrl, '/api/records?type=permit', { projectId: 'PR-2026-001', headers: bearer(sessions.engineering_manager) })
  assert.equal(engineeringPermitDenied.status, 403)
  const engineeringCrane = await api(authServer.baseUrl, '/api/records?type=tower_crane', { projectId: 'PR-2026-001', headers: bearer(sessions.engineering_manager) })
  assert.equal(engineeringCrane.status, 200)
  const qualityIncidentDenied = await api(authServer.baseUrl, '/api/records?type=incident', { projectId: 'PR-2026-001', headers: bearer(sessions.quality_manager) })
  assert.equal(qualityIncidentDenied.status, 403)
  const qualityNcr = await api(authServer.baseUrl, '/api/records?type=ncr', { projectId: 'PR-2026-001', headers: bearer(sessions.quality_manager) })
  assert.equal(qualityNcr.status, 200)
  const procurementWorkerDenied = await api(authServer.baseUrl, '/api/records?type=worker', { projectId: 'PR-2026-001', headers: bearer(sessions.procurement_manager) })
  assert.equal(procurementWorkerDenied.status, 403)

  // Roles and departments catalogues.
  const roles = await api(authServer.baseUrl, '/api/roles', { headers: bearer(sessions.org_admin) })
  assert.equal(roles.status, 200)
  assert.ok(roles.data.roles.some((role) => role.id === 'safety_manager' && role.primary && role.department === 'safety'))
  assert.ok(roles.data.roles.some((role) => role.id === 'procurement_manager' && role.primary))

  // User administration (organization admin only).
  const adminToken = sessions.org_admin
  const safetyUsersDenied = await api(authServer.baseUrl, '/api/users', { headers: bearer(safetyToken) })
  assert.equal(safetyUsersDenied.status, 403)
  const users = await api(authServer.baseUrl, '/api/users', { headers: bearer(adminToken) })
  assert.equal(users.status, 200)
  assert.equal(users.data.users.length, 9)
  assert.equal(JSON.stringify(users.data).includes('scrypt$'), false)
  assert.equal(JSON.stringify(users.data).includes('password'), false)

  const invalidRole = await api(authServer.baseUrl, '/api/users', { method: 'POST', headers: bearer(adminToken), body: { username: 'bad.role', displayName: 'Bad Role', role: 'wizard', password: 'StrongPass#2026' } })
  assert.equal(invalidRole.status, 400)
  const invalidProject = await api(authServer.baseUrl, '/api/users', { method: 'POST', headers: bearer(adminToken), body: { username: 'bad.project', displayName: 'Bad Project', role: 'safety_officer', password: 'StrongPass#2026', projectIds: ['PR-0000-000'] } })
  assert.equal(invalidProject.status, 400)
  const shortPassword = await api(authServer.baseUrl, '/api/users', { method: 'POST', headers: bearer(adminToken), body: { username: 'short.pass', displayName: 'Short Pass', role: 'safety_officer', password: 'short' } })
  assert.equal(shortPassword.status, 400)
  const invalidPhone = await api(authServer.baseUrl, '/api/users', { method: 'POST', headers: bearer(adminToken), body: { username: 'bad.phone', displayName: 'Bad Phone', role: 'safety_officer', password: 'StrongPass#2026', phone: '12ab' } })
  assert.equal(invalidPhone.status, 400)

  const createdUser = await api(authServer.baseUrl, '/api/users', {
    method: 'POST', headers: bearer(adminToken),
    body: { username: 'hr.new', displayName: 'New HR Officer', department: 'hr', role: 'workforce_admin', password: 'StrongPass#2026', phone: '+91 98111 22334', projectIds: ['PR-2026-001'] },
  })
  assert.equal(createdUser.status, 201)
  assert.equal(createdUser.data.user.username, 'hr.new')
  assert.equal(createdUser.data.user.department, 'hr')
  assert.equal(createdUser.data.user.phone, '919811122334')
  assert.deepEqual(createdUser.data.user.projectIds, ['PR-2026-001'])
  const newUserId = createdUser.data.user.id

  const duplicateUsername = await api(authServer.baseUrl, '/api/users', { method: 'POST', headers: bearer(adminToken), body: { username: 'HR.NEW', displayName: 'Duplicate', role: 'safety_officer', password: 'StrongPass#2026' } })
  assert.equal(duplicateUsername.status, 409)
  const duplicatePhone = await api(authServer.baseUrl, '/api/users', { method: 'POST', headers: bearer(adminToken), body: { username: 'hr.phone', displayName: 'Duplicate Phone', role: 'safety_officer', password: 'StrongPass#2026', phone: '919811122334' } })
  assert.equal(duplicatePhone.status, 409)

  const newUserLogin = await loginAs(authServer.baseUrl, 'hr.new', 'StrongPass#2026')
  assert.equal(newUserLogin.status, 200)
  assert.equal(newUserLogin.data.user.role, 'workforce_admin')
  const newUserContext = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: bearer(newUserLogin.data.token) })
  assert.equal(newUserContext.status, 200)
  assert.deepEqual(newUserContext.data.projects.map((project) => project.id), ['PR-2026-001'])
  const newUserOutOfScope = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-014', headers: bearer(newUserLogin.data.token) })
  assert.equal(newUserOutOfScope.status, 403)

  const changedRole = await api(authServer.baseUrl, `/api/users/${newUserId}`, { method: 'PATCH', headers: bearer(adminToken), body: { role: 'safety_officer' } })
  assert.equal(changedRole.status, 200)
  assert.equal(changedRole.data.user.role, 'safety_officer')
  assert.equal(changedRole.data.user.department, 'safety')
  const invalidPatch = await api(authServer.baseUrl, `/api/users/${newUserId}`, { method: 'PATCH', headers: bearer(adminToken), body: { phone: '12ab' } })
  assert.equal(invalidPatch.status, 400)
  const unknownPatch = await api(authServer.baseUrl, '/api/users/does-not-exist', { method: 'PATCH', headers: bearer(adminToken), body: { displayName: 'Nobody' } })
  assert.equal(unknownPatch.status, 404)
  const nonAdminPatch = await api(authServer.baseUrl, `/api/users/${newUserId}`, { method: 'PATCH', headers: bearer(safetyToken), body: { displayName: 'Not Allowed' } })
  assert.equal(nonAdminPatch.status, 403)
  const selfDeactivate = await api(authServer.baseUrl, `/api/users/${safetyLogin.data.user.id}`, { method: 'PATCH', headers: bearer(safetyToken), body: { displayName: 'Self Edit Attempt' } })
  assert.equal(selfDeactivate.status, 403)

  const deactivated = await api(authServer.baseUrl, `/api/users/${newUserId}`, { method: 'PATCH', headers: bearer(adminToken), body: { active: false } })
  assert.equal(deactivated.status, 200)
  assert.equal(deactivated.data.user.active, false)
  const deactivatedLogin = await loginAs(authServer.baseUrl, 'hr.new', 'StrongPass#2026')
  assert.equal(deactivatedLogin.status, 401)
  const deactivatedTokenUse = await api(authServer.baseUrl, '/api/context', { headers: bearer(newUserLogin.data.token) })
  assert.equal(deactivatedTokenUse.status, 401)

  const adminId = (await api(authServer.baseUrl, '/api/auth/me', { headers: bearer(adminToken) })).data.user.id
  const selfDeactivateAdmin = await api(authServer.baseUrl, `/api/users/${adminId}`, { method: 'PATCH', headers: bearer(adminToken), body: { active: false } })
  assert.equal(selfDeactivateAdmin.status, 400)

  // Logout invalidates only the caller's session.
  const logout = await api(authServer.baseUrl, '/api/auth/logout', { method: 'POST', headers: bearer(sessions.procurement_manager) })
  assert.equal(logout.status, 200)
  assert.match(logout.headers.get('set-cookie') ?? '', /Max-Age=0/)
  const afterLogout = await api(authServer.baseUrl, '/api/context', { headers: bearer(sessions.procurement_manager) })
  assert.equal(afterLogout.status, 401)
  const adminStillValid = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: bearer(adminToken) })
  assert.equal(adminStillValid.status, 200)

  // The audit trail records sign-ins and refused sign-in attempts.
  const audit = await api(authServer.baseUrl, '/api/audit', { projectId: 'PR-2026-001', headers: bearer(adminToken) })
  assert.ok(audit.data.events.some((event) => event.action === 'login'))
  assert.ok(audit.data.events.some((event) => event.action === 'login_failed'))
  assert.ok(audit.data.events.some((event) => event.action === 'user_created'))
})

test('safety roles can view and raise PPE & material requests while restricted roles stay blocked', async () => {
  // Register catalog: the PPE / material workflow lives on the existing purchase_request register.
  const catalog = await api(main.baseUrl, '/api/registers')
  assert.equal(catalog.status, 200)
  const ppeRequest = catalog.data.registers.purchase_request
  assert.equal(ppeRequest.label, 'PPE & Material Request')
  assert.equal(ppeRequest.module, 'PPE & Materials')
  assert.equal(ppeRequest.prefix, 'PUR')
  assert.equal(ppeRequest.initialStatus, 'Draft')
  const fieldKeys = ppeRequest.fields.map((field) => field.key)
  for (const key of ['requestType', 'items', 'size', 'quantity', 'deliveryLocation', 'budget', 'approver']) {
    assert.ok(fieldKeys.includes(key), `purchase_request field ${key}`)
  }
  assert.ok(ppeRequest.fields.find((field) => field.key === 'requestType').options.includes('PPE'))
  assert.ok(ppeRequest.fields.find((field) => field.key === 'requestType').options.includes('Material'))

  // Role policy: safety managers, safety officers and supervisors may raise PPE / material requests.
  for (const role of ['safety_manager', 'safety_officer', 'supervisor']) {
    assert.equal(canViewType(role, 'purchase_request'), true, `${role} can view purchase_request`)
    assert.equal(canCreateRecord(role, 'purchase_request'), true, `${role} can create purchase_request`)
    assert.ok(allowedTypesForRole(role).includes('purchase_request'))
    assert.ok(createTypesForRole(role).includes('purchase_request'))
  }
  for (const role of ['gate_operator', 'workforce_admin', 'quality_manager', 'engineering_manager', 'worker']) {
    assert.equal(canCreateRecord(role, 'purchase_request'), false, `${role} cannot create purchase_request`)
  }

  const year = new Date().getUTCFullYear()

  // Safety manager and safety officer sessions can list and create PPE requests.
  for (const [username, owner, requestName, requestType, items] of [
    ['safety.manager', 'David Raj', 'PPE request — full-body harnesses for Block C', 'PPE', 'Full-body harness x4, double-lanyard x4, cut-resistant gloves x20'],
    ['safety.officer', 'Meera S.', 'Material request — edge protection clamps', 'Material', 'Scaffold clamp couplers x60, toe-board brackets x20'],
  ]) {
    const login = await loginAs(authServer.baseUrl, username)
    assert.equal(login.status, 200, `${username} signs in`)
    const token = login.data.token
    const context = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: bearer(token) })
    assert.equal(context.status, 200)
    assert.ok(context.data.allowedTypes.includes('purchase_request'), `${username} allowedTypes includes purchase_request`)
    assert.ok(context.data.createTypes.includes('purchase_request'), `${username} createTypes includes purchase_request`)

    const list = await api(authServer.baseUrl, '/api/records?type=purchase_request&limit=100', { projectId: 'PR-2026-001', headers: bearer(token) })
    assert.equal(list.status, 200, `${username} can list PPE requests`)
    assert.ok(list.data.records.every((record) => record.type === 'purchase_request'))

    const missingRequired = await api(authServer.baseUrl, '/api/records', {
      method: 'POST', projectId: 'PR-2026-001', headers: bearer(token),
      body: { module: 'PPE & Materials', type: 'purchase_request', name: 'Incomplete PPE request', owner, status: 'Draft', date: '2026-12-22', meta: { requestType: 'PPE' } },
    })
    assert.equal(missingRequired.status, 400, `${username} invalid PPE request is rejected`)
    assert.ok(missingRequired.data.details.some((issue) => /PPE \/ items required is required/.test(issue)))

    const created = await api(authServer.baseUrl, '/api/records', {
      method: 'POST', projectId: 'PR-2026-001', headers: bearer(token),
      body: {
        module: 'PPE & Materials', type: 'purchase_request', name: requestName, owner, status: 'Draft', date: '2026-12-22',
        meta: { requestType, items, size: 'L / 9', quantity: 'As listed', deliveryLocation: 'Block C site store', budget: 18500, approver: 'Project Manager' },
      },
    })
    assert.equal(created.status, 201, `${username} can raise a PPE request`)
    assert.match(created.data.record.code, new RegExp(`^PUR-${year}-\\d{3}$`))
    assert.equal(created.data.record.type, 'purchase_request')
    assert.equal(created.data.record.module, 'PPE & Materials')
    assert.equal(created.data.record.status, 'Draft')
    assert.equal(created.data.record.meta.requestType, requestType)
    assert.equal(created.data.record.meta.items, items)
    assert.equal(created.data.record.meta.budget, 18500)

    // Biggie can focus on the PPE & Material Request register for safety roles.
    const ai = await api(authServer.baseUrl, '/api/ai/chat', {
      method: 'POST', projectId: 'PR-2026-001', headers: bearer(token),
      body: { message: 'How many are open?', focusType: 'purchase_request' },
    })
    assert.equal(ai.status, 200, `${username} Biggie focus on PPE requests`)
    assert.equal(ai.data.reply.meta.focusType, 'purchase_request')
    assert.match(ai.data.reply.content, /PPE & Material Request/)
  }

  // Restricted roles cannot read, create or ask Biggie about PPE / material requests.
  const validRestrictedPayload = {
    module: 'PPE & Materials', type: 'purchase_request', name: 'Gate should not raise PPE request', owner: 'Senthil V.', status: 'Draft', date: '2026-12-22',
    meta: { requestType: 'PPE', items: 'Safety helmets x2', approver: 'Project Manager' },
  }
  const restrictedLogins = [
    ['security.officer', 'gate_operator', 'Senthil V.'],
    ['hr.manager', 'workforce_admin', 'Kavya M.'],
    ['quality.manager', 'quality_manager', 'Priya N.'],
  ]
  for (const [username, role, owner] of restrictedLogins) {
    const login = await loginAs(authServer.baseUrl, username)
    assert.equal(login.status, 200, `${username} signs in`)
    const token = login.data.token
    const context = await api(authServer.baseUrl, '/api/context', { projectId: 'PR-2026-001', headers: bearer(token) })
    assert.equal(context.data.role, role)
    assert.equal(context.data.createTypes.includes('purchase_request'), false, `${username} cannot create purchase_request`)
    const list = await api(authServer.baseUrl, '/api/records?type=purchase_request', { projectId: 'PR-2026-001', headers: bearer(token) })
    assert.equal(list.status, 403, `${username} cannot list PPE requests`)
    const create = await api(authServer.baseUrl, '/api/records', {
      method: 'POST', projectId: 'PR-2026-001', headers: bearer(token),
      body: { ...validRestrictedPayload, owner },
    })
    assert.equal(create.status, 403, `${username} cannot create PPE requests`)
    const ai = await api(authServer.baseUrl, '/api/ai/chat', {
      method: 'POST', projectId: 'PR-2026-001', headers: bearer(token),
      body: { message: 'Show PPE requests', focusType: 'purchase_request' },
    })
    assert.equal(ai.status, 403, `${username} cannot focus Biggie on PPE requests`)
  }
})

test('workforce controls: staff directory, security team, ID card rejection, legal vault and induction documents', async () => {
  const projectId = 'PR-2026-001'
  const tokenFor = async (username) => {
    const login = await loginAs(authServer.baseUrl, username)
    assert.equal(login.status, 200, `${username} should sign in`)
    return login.data.token
  }
  const tokens = {
    admin: await tokenFor('admin'), safetyManager: await tokenFor('safety.manager'), safetyOfficer: await tokenFor('safety.officer'),
    hr: await tokenFor('hr.manager'), gate: await tokenFor('security.officer'), contractor: await tokenFor('contractor'), quality: await tokenFor('quality.manager'),
  }
  const ctx = async (token) => (await api(authServer.baseUrl, '/api/context', { projectId, headers: bearer(token) })).data

  // Capability flags are exposed per role so the UI never offers dead-end actions.
  const adminCtx = await ctx(tokens.admin)
  assert.equal(adminCtx.canManageStaff, true)
  assert.equal(adminCtx.canManageSecurityTeam, true)
  assert.equal(adminCtx.canControlIdCards, true)
  assert.equal(adminCtx.canManageLegalDocs, true)
  assert.equal(adminCtx.canDeleteLegalDocs, true)
  assert.equal(adminCtx.canUploadInductionDocs, true)
  assert.equal(adminCtx.canReviewInductionDocs, true)
  assert.equal(adminCtx.canViewDownloadDocs, true)
  assert.equal(adminCtx.canUploadDownloadDocs, true)
  assert.equal(adminCtx.canDeleteDownloadDocs, true)
  assert.equal(adminCtx.capabilities.canManageStaff, true)
  assert.equal(adminCtx.capabilities.canUploadDownloadDocs, true)
  const safetyCtx = await ctx(tokens.safetyManager)
  assert.equal(safetyCtx.canManageStaff, false)
  assert.equal(safetyCtx.canManageSecurityTeam, true)
  assert.equal(safetyCtx.canControlIdCards, true)
  assert.equal(safetyCtx.canManageLegalDocs, true)
  assert.equal(safetyCtx.canReviewInductionDocs, true)
  assert.equal(safetyCtx.canUploadDownloadDocs, true)
  assert.equal(safetyCtx.canDeleteDownloadDocs, true)
  const safetyOfficerCtx = await ctx(tokens.safetyOfficer)
  assert.equal(safetyOfficerCtx.canViewDownloadDocs, true)
  assert.equal(safetyOfficerCtx.canUploadDownloadDocs, true)
  assert.equal(safetyOfficerCtx.canDeleteDownloadDocs, false)
  const hrCtx = await ctx(tokens.hr)
  assert.equal(hrCtx.canManageStaff, true)
  assert.equal(hrCtx.canManageSecurityTeam, false)
  assert.equal(hrCtx.canControlIdCards, false)
  assert.equal(hrCtx.canViewIdCardControl, true)
  assert.equal(hrCtx.canViewLegalDocs, false)
  assert.equal(hrCtx.canReviewInductionDocs, true)
  assert.equal(hrCtx.canViewDownloadDocs, true)
  assert.equal(hrCtx.canUploadDownloadDocs, false)
  assert.equal(hrCtx.canDeleteDownloadDocs, false)
  const gateCtx = await ctx(tokens.gate)
  assert.equal(gateCtx.canViewSecurityTeam, true)
  assert.equal(gateCtx.canManageSecurityTeam, false)
  assert.equal(gateCtx.canViewIdCardControl, true)
  assert.equal(gateCtx.canControlIdCards, false)
  assert.equal(gateCtx.canViewLegalDocs, false)
  assert.equal(gateCtx.canViewDownloadDocs, true)
  assert.equal(gateCtx.canUploadDownloadDocs, false)
  const contractorCtx = await ctx(tokens.contractor)
  assert.equal(contractorCtx.role, 'contractor')
  assert.equal(contractorCtx.canUploadInductionDocs, true)
  assert.equal(contractorCtx.canReviewInductionDocs, false)
  assert.equal(contractorCtx.canManageStaff, false)
  assert.equal(contractorCtx.canViewDownloadDocs, true)
  assert.equal(contractorCtx.canUploadDownloadDocs, false)
  assert.equal(contractorCtx.canDeleteDownloadDocs, false)
  assert.deepEqual(contractorCtx.createTypes, [])
  const qualityCtx = await ctx(tokens.quality)
  assert.equal(qualityCtx.canViewLegalDocs, false)
  assert.equal(qualityCtx.canViewInductionDocs, false)
  assert.equal(qualityCtx.canManageStaff, false)
  assert.equal(qualityCtx.canViewDownloadDocs, true)
  assert.equal(qualityCtx.canUploadDownloadDocs, false)

  // ---------- Staff directory (employees & contractors) with IN / OUT movements ----------
  const seededStaff = await api(authServer.baseUrl, '/api/staff', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(seededStaff.status, 200)
  assert.ok(seededStaff.data.staff.length >= 8)
  assert.ok(seededStaff.data.staff.some((row) => row.staffType === 'employee') && seededStaff.data.staff.some((row) => row.staffType === 'contractor'))
  assert.ok(seededStaff.data.staff.every((row) => Array.isArray(row.movements)))

  const staffDenied = await api(authServer.baseUrl, '/api/staff', {
    method: 'POST', projectId, headers: bearer(tokens.safetyManager),
    body: { staffType: 'employee', name: 'Denied Employee' },
  })
  assert.equal(staffDenied.status, 403)
  const contractorStaffDenied = await api(authServer.baseUrl, '/api/staff', {
    method: 'POST', projectId, headers: bearer(tokens.contractor), body: { staffType: 'contractor', name: 'Denied Contractor', company: 'X' },
  })
  assert.equal(contractorStaffDenied.status, 403)
  const invalidStaff = await api(authServer.baseUrl, '/api/staff', {
    method: 'POST', projectId, headers: bearer(tokens.admin), body: { staffType: 'contractor', name: 'A', company: '', email: 'bad-email' },
  })
  assert.equal(invalidStaff.status, 400)
  assert.ok(invalidStaff.data.details.some((issue) => /Company is required/.test(issue)))
  assert.ok(invalidStaff.data.details.some((issue) => /email/i.test(issue)))
  const allProjectsStaff = await api(authServer.baseUrl, '/api/staff', {
    method: 'POST', projectId: 'all', headers: bearer(tokens.admin), body: { staffType: 'employee', name: 'No Project Selected' },
  })
  assert.equal(allProjectsStaff.status, 409)

  const newEmployee = await api(authServer.baseUrl, '/api/staff', {
    method: 'POST', projectId, headers: bearer(tokens.admin),
    body: { staffType: 'employee', name: 'Rahul Verma', department: 'Safety', roleTitle: 'Safety Steward', phone: '+91 98111 44556', email: 'rahul.verma@santra.example', idNumber: 'ID-DL-22019', joinedOn: '2025-03-15', notes: 'Joined NCR safety team.' },
  })
  assert.equal(newEmployee.status, 201)
  assert.match(newEmployee.data.staff.code, /^EMP-\d{4}$/)
  assert.equal(newEmployee.data.staff.status, 'Out')
  assert.equal(newEmployee.data.staff.createdByName, 'Logesh Kannan')
  const employeeId = newEmployee.data.staff.id

  const newContractor = await api(authServer.baseUrl, '/api/staff', {
    method: 'POST', projectId, headers: bearer(tokens.hr),
    body: { staffType: 'contractor', name: 'Suresh Painter', company: 'Deccan Coatings Pvt Ltd', roleTitle: 'Painter', phone: '+91 98111 44557', joinedOn: '2026-12-19', status: 'In' },
  })
  assert.equal(newContractor.status, 201)
  assert.match(newContractor.data.staff.code, /^CON-\d{6,}$|^CON-\d{4}$/)
  assert.equal(newContractor.data.staff.status, 'In')
  assert.equal(newContractor.data.staff.lastInAt !== null, true)
  assert.equal(newContractor.data.staff.movements.length, 1)
  const contractorId = newContractor.data.staff.id

  const checkIn = await api(authServer.baseUrl, `/api/staff/${employeeId}/movements`, { method: 'POST', projectId, headers: bearer(tokens.hr), body: { direction: 'IN', note: 'Morning shift' } })
  assert.equal(checkIn.status, 200)
  assert.equal(checkIn.data.staff.status, 'In')
  assert.equal(checkIn.data.movement.direction, 'IN')
  assert.equal(checkIn.data.staff.movements.length, 1)
  assert.ok(checkIn.data.staff.lastInAt)
  const duplicateIn = await api(authServer.baseUrl, `/api/staff/${employeeId}/movements`, { method: 'POST', projectId, headers: bearer(tokens.hr), body: { direction: 'IN' } })
  assert.equal(duplicateIn.status, 409)
  const checkOut = await api(authServer.baseUrl, `/api/staff/${employeeId}/movements`, { method: 'POST', projectId, headers: bearer(tokens.hr), body: { direction: 'OUT', note: 'Site visit' } })
  assert.equal(checkOut.status, 200)
  assert.equal(checkOut.data.staff.status, 'Out')
  assert.equal(checkOut.data.staff.movements.length, 2)
  assert.ok(checkOut.data.staff.lastOutAt)
  const movementDenied = await api(authServer.baseUrl, `/api/staff/${employeeId}/movements`, { method: 'POST', projectId, headers: bearer(tokens.quality), body: { direction: 'IN' } })
  assert.equal(movementDenied.status, 403)

  // Sort and date / month / year filters.
  const yearMonth = await api(authServer.baseUrl, '/api/staff?year=2025&month=3&sort=name', { projectId, headers: bearer(tokens.admin) })
  assert.equal(yearMonth.status, 200)
  assert.ok(yearMonth.data.staff.some((row) => row.id === employeeId))
  assert.ok(yearMonth.data.staff.every((row) => row.joinedOn.startsWith('2025-03-')))
  assert.deepEqual([...yearMonth.data.staff.map((row) => row.name)], [...yearMonth.data.staff.map((row) => row.name)].sort((a, b) => a.localeCompare(b)))
  const byType = await api(authServer.baseUrl, '/api/staff?type=contractor&status=In&sort=oldest', { projectId, headers: bearer(tokens.admin) })
  assert.equal(byType.status, 200)
  assert.ok(byType.data.staff.every((row) => row.staffType === 'contractor' && row.status === 'In'))
  assert.ok(byType.data.staff.some((row) => row.id === contractorId))
  const newest = await api(authServer.baseUrl, '/api/staff?sort=newest', { projectId, headers: bearer(tokens.admin) })
  const oldest = await api(authServer.baseUrl, '/api/staff?sort=oldest', { projectId, headers: bearer(tokens.admin) })
  assert.equal(newest.data.staff[0].createdAt >= newest.data.staff[1].createdAt, true)
  assert.equal(oldest.data.staff[0].createdAt <= oldest.data.staff[1].createdAt, true)
  assert.ok(newest.data.summary.in >= 1)

  const patchStaff = await api(authServer.baseUrl, `/api/staff/${employeeId}`, { method: 'PATCH', projectId, headers: bearer(tokens.admin), body: { email: 'not-an-email' } })
  assert.equal(patchStaff.status, 400)
  const updatedStaff = await api(authServer.baseUrl, `/api/staff/${employeeId}`, { method: 'PATCH', projectId, headers: bearer(tokens.admin), body: { roleTitle: 'Lead Safety Steward', notes: 'Updated role' } })
  assert.equal(updatedStaff.status, 200)
  assert.equal(updatedStaff.data.staff.roleTitle, 'Lead Safety Steward')
  const deactivated = await api(authServer.baseUrl, `/api/staff/${contractorId}`, { method: 'PATCH', projectId, headers: bearer(tokens.admin), body: { active: false } })
  assert.equal(deactivated.status, 200)
  assert.equal(deactivated.data.staff.status, 'Inactive')
  const inactiveMovement = await api(authServer.baseUrl, `/api/staff/${contractorId}/movements`, { method: 'POST', projectId, headers: bearer(tokens.admin), body: { direction: 'OUT' } })
  assert.equal(inactiveMovement.status, 409)
  const removedEmployee = await api(authServer.baseUrl, `/api/staff/${employeeId}`, { method: 'DELETE', projectId, headers: bearer(tokens.admin) })
  assert.equal(removedEmployee.status, 200)
  const removedContractor = await api(authServer.baseUrl, `/api/staff/${contractorId}`, { method: 'DELETE', projectId, headers: bearer(tokens.admin) })
  assert.equal(removedContractor.status, 200)
  const afterDelete = await api(authServer.baseUrl, '/api/staff?q=Rahul Verma', { projectId, headers: bearer(tokens.admin) })
  assert.equal(afterDelete.data.staff.some((row) => row.id === employeeId), false)

  // ---------- Security team roster ----------
  const securityDeniedHr = await api(authServer.baseUrl, '/api/security-team', { projectId, headers: bearer(tokens.hr) })
  assert.equal(securityDeniedHr.status, 403)
  const securityReadOnly = await api(authServer.baseUrl, '/api/security-team', { projectId, headers: bearer(tokens.safetyOfficer) })
  assert.equal(securityReadOnly.status, 200)
  assert.equal(securityReadOnly.data.canManage, false)
  assert.ok(securityReadOnly.data.members.length >= 5)
  const securityOfficerAdd = await api(authServer.baseUrl, '/api/security-team', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer), body: { name: 'Not Allowed', designation: 'Guard' },
  })
  assert.equal(securityOfficerAdd.status, 403)
  const gateSecurity = await api(authServer.baseUrl, '/api/security-team', { projectId, headers: bearer(tokens.gate) })
  assert.equal(gateSecurity.status, 200)
  assert.equal(gateSecurity.data.canManage, false)
  const invalidSecurity = await api(authServer.baseUrl, '/api/security-team', {
    method: 'POST', projectId, headers: bearer(tokens.safetyManager), body: { name: 'X', designation: '', phone: 'abc', status: 'Sleeping' },
  })
  assert.equal(invalidSecurity.status, 400)
  assert.ok(invalidSecurity.data.details.length >= 3)
  const newGuard = await api(authServer.baseUrl, '/api/security-team', {
    method: 'POST', projectId, headers: bearer(tokens.safetyManager),
    body: { name: 'Vikram Singh', designation: 'Security Guard', gateAssignment: 'East Gate', shift: 'Shift B', phone: '+91 98420 39999', idNumber: 'PSARA-TN-2001', status: 'On duty', joinedOn: '2026-12-01', notes: 'Joined East Gate shift B.' },
  })
  assert.equal(newGuard.status, 201)
  assert.match(newGuard.data.member.code, /^SEC-\d{3}$/)
  const guardId = newGuard.data.member.id
  const guardPatch = await api(authServer.baseUrl, `/api/security-team/${guardId}`, { method: 'PATCH', projectId, headers: bearer(tokens.admin), body: { status: 'On leave', shift: 'Shift C' } })
  assert.equal(guardPatch.status, 200)
  assert.equal(guardPatch.data.member.status, 'On leave')
  assert.equal(guardPatch.data.member.shift, 'Shift C')
  const guardPatchDenied = await api(authServer.baseUrl, `/api/security-team/${guardId}`, { method: 'PATCH', projectId, headers: bearer(tokens.gate), body: { status: 'On duty' } })
  assert.equal(guardPatchDenied.status, 403)
  const securityFiltered = await api(authServer.baseUrl, '/api/security-team?status=On%20leave&q=Vikram', { projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(securityFiltered.data.members.length, 1)
  const guardRemoved = await api(authServer.baseUrl, `/api/security-team/${guardId}`, { method: 'DELETE', projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(guardRemoved.status, 200)

  // ---------- ID card control + rejection enforced at the gate ----------
  const cardDenied = await api(authServer.baseUrl, '/api/id-card-control', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(cardDenied.status, 403)
  const cardQualityDenied = await api(authServer.baseUrl, '/api/id-card-control', { projectId, headers: bearer(tokens.quality) })
  assert.equal(cardQualityDenied.status, 403)
  const cardGate = await api(authServer.baseUrl, '/api/id-card-control', { projectId, headers: bearer(tokens.gate) })
  assert.equal(cardGate.status, 200)
  assert.equal(cardGate.data.canControl, false)
  const cardControl = await api(authServer.baseUrl, '/api/id-card-control', { projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(cardControl.status, 200)
  assert.equal(cardControl.data.canControl, true)
  const arun = cardControl.data.cards.find((card) => card.code === 'WRK-08421')
  assert.ok(arun)
  assert.equal(arun.cardState, 'Active')
  const meena = cardControl.data.cards.find((card) => card.code === 'WRK-09118')
  assert.ok(meena)
  const gateCardDenied = await api(authServer.baseUrl, `/api/id-card-control/${arun.workerId}`, { method: 'POST', projectId, headers: bearer(tokens.gate), body: { decision: 'reject', reason: 'Gate cannot reject' } })
  assert.equal(gateCardDenied.status, 403)
  const rejectNoReason = await api(authServer.baseUrl, `/api/id-card-control/${arun.workerId}`, { method: 'POST', projectId, headers: bearer(tokens.safetyManager), body: { decision: 'reject', reason: '' } })
  assert.equal(rejectNoReason.status, 400)
  const rejected = await api(authServer.baseUrl, `/api/id-card-control/${arun.workerId}`, { method: 'POST', projectId, headers: bearer(tokens.safetyManager), body: { decision: 'reject', reason: 'Forged medical fitness certificate' } })
  assert.equal(rejected.status, 200)
  assert.equal(rejected.data.card.cardState, 'Rejected')
  assert.equal(rejected.data.card.reason, 'Forged medical fitness certificate')
  assert.equal(rejected.data.card.decidedByName, 'David Raj')

  const blockedScan = await api(authServer.baseUrl, '/api/gate/scan', { method: 'POST', projectId, headers: bearer(tokens.gate), body: { code: 'WRK-08421' } })
  assert.equal(blockedScan.status, 200)
  assert.equal(blockedScan.data.eligible, false)
  assert.equal(blockedScan.data.idCard.rejected, true)
  assert.match(blockedScan.data.message, /ID card rejected: Forged medical fitness certificate/)
  assert.equal(blockedScan.data.authorization.verified, false)
  const blockedAction = await api(authServer.baseUrl, '/api/gate/action', { method: 'POST', projectId, headers: bearer(tokens.gate), body: { code: 'WRK-08421', direction: 'OUT', gate: 'North Gate', method: 'QR scan' } })
  assert.equal(blockedAction.status, 403)
  assert.match(blockedAction.data.error, /ID card rejected/)
  const otherScan = await api(authServer.baseUrl, '/api/gate/scan', { method: 'POST', projectId, headers: bearer(tokens.gate), body: { code: 'WRK-09118' } })
  assert.equal(otherScan.data.eligible, true)
  const gateRoster = await api(authServer.baseUrl, '/api/gate', { projectId, headers: bearer(tokens.gate) })
  assert.equal(gateRoster.data.workers.find((worker) => worker.code === 'WRK-08421').idCardRejected, true)
  const filteredCards = await api(authServer.baseUrl, '/api/id-card-control?status=Rejected', { projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(filteredCards.data.cards.length, 1)
  assert.equal(filteredCards.data.summary.rejected, 1)

  const resetCard = await api(authServer.baseUrl, `/api/id-card-control/${arun.workerId}`, { method: 'POST', projectId, headers: bearer(tokens.safetyOfficer), body: { decision: 'reset' } })
  assert.equal(resetCard.status, 200)
  assert.equal(resetCard.data.card.cardState, 'Active')
  assert.equal(resetCard.data.card.reason, '')
  const restoredScan = await api(authServer.baseUrl, '/api/gate/scan', { method: 'POST', projectId, headers: bearer(tokens.gate), body: { code: 'WRK-08421' } })
  assert.equal(restoredScan.data.eligible, true)
  const approvedCard = await api(authServer.baseUrl, `/api/id-card-control/${meena.workerId}`, { method: 'POST', projectId, headers: bearer(tokens.safetyOfficer), body: { decision: 'approve' } })
  assert.equal(approvedCard.status, 200)
  assert.equal(approvedCard.data.card.cardState, 'Approved')
  const approvedScan = await api(authServer.baseUrl, '/api/gate/scan', { method: 'POST', projectId, headers: bearer(tokens.gate), body: { code: 'WRK-09118' } })
  assert.equal(approvedScan.data.eligible, true)
  await api(authServer.baseUrl, `/api/id-card-control/${meena.workerId}`, { method: 'POST', projectId, headers: bearer(tokens.safetyManager), body: { decision: 'reset' } })

  // ---------- Legal document vault with stored copies ----------
  const legalDenied = await api(authServer.baseUrl, '/api/legal-documents', { projectId, headers: bearer(tokens.hr) })
  assert.equal(legalDenied.status, 403)
  const legalContractorDenied = await api(authServer.baseUrl, '/api/legal-documents', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(legalContractorDenied.status, 403)
  const legalSecurityDenied = await api(authServer.baseUrl, '/api/legal-documents', {
    method: 'POST', projectId, headers: bearer(tokens.gate), body: { title: 'Gate cannot store this' },
  })
  assert.equal(legalSecurityDenied.status, 403)
  const legalInvalid = await api(authServer.baseUrl, '/api/legal-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { title: 'X', category: 'Random', issueDate: '2026-12-10', expiryDate: '2026-01-01' },
  })
  assert.equal(legalInvalid.status, 400)
  assert.ok(legalInvalid.data.details.some((issue) => /category/.test(issue)))
  assert.ok(legalInvalid.data.details.some((issue) => /Expiry date cannot be before/.test(issue)))
  const stored = await api(authServer.baseUrl, '/api/legal-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { title: 'Pollution Control Consent — Metro Rail Depot', documentNumber: 'TNPCB/CTE/2025/5512', category: 'Statutory Licence', party: 'Tamil Nadu Pollution Control Board', issueDate: '2025-11-05', expiryDate: '2028-11-04', confidentiality: 'Confidential', status: 'Active', version: '1.2', tags: 'tnpcb, consent, environment', notes: 'Consent to establish and operate.' },
  })
  assert.equal(stored.status, 201)
  assert.equal(stored.data.document.title, 'Pollution Control Consent — Metro Rail Depot')
  assert.deepEqual(stored.data.document.attachments, [])
  const legalId = stored.data.document.id
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')
  const attachDenied = await api(authServer.baseUrl, `/api/legal-documents/${legalId}/attachments`, {
    method: 'POST', projectId, headers: bearer(tokens.hr), body: { fileName: 'copy.pdf', dataBase64: pdfBytes.toString('base64') },
  })
  assert.equal(attachDenied.status, 403)
  const badExtension = await api(authServer.baseUrl, `/api/legal-documents/${legalId}/attachments`, {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer), body: { fileName: 'payload.exe', dataBase64: pdfBytes.toString('base64') },
  })
  assert.equal(badExtension.status, 400)
  const emptyUpload = await api(authServer.baseUrl, `/api/legal-documents/${legalId}/attachments`, {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer), body: { fileName: 'copy.pdf', dataBase64: '' },
  })
  assert.equal(emptyUpload.status, 400)
  const attached = await api(authServer.baseUrl, `/api/legal-documents/${legalId}/attachments`, {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { fileName: 'TNPCB_Consent_Copy.pdf', dataBase64: pdfBytes.toString('base64'), label: 'Scanned original' },
  })
  assert.equal(attached.status, 201)
  assert.equal(attached.data.document.attachments.length, 1)
  const copy = attached.data.document.attachments[0]
  assert.equal(copy.fileName, 'TNPCB_Consent_Copy.pdf')
  assert.equal(copy.sizeBytes, pdfBytes.length)
  assert.equal(copy.mimeType, 'application/pdf')
  assert.equal(copy.label, 'Scanned original')
  assert.equal(copy.uploadedBy, 'safety.officer')
  assert.equal(copy.uploaderName, 'Meera S.')
  assert.equal('content' in copy, false)

  const downloadResponse = await fetch(`${authServer.baseUrl}/api/attachments/${copy.id}/download?disposition=inline`, {
    headers: { 'x-project-id': projectId, ...bearer(tokens.safetyManager) },
  })
  assert.equal(downloadResponse.status, 200)
  assert.equal(downloadResponse.headers.get('content-type'), 'application/pdf')
  assert.match(downloadResponse.headers.get('content-disposition'), /^inline; filename="TNPCB_Consent_Copy.pdf"/)
  const downloadedBytes = Buffer.from(await downloadResponse.arrayBuffer())
  assert.deepEqual(downloadedBytes, pdfBytes)
  const downloadDenied = await api(authServer.baseUrl, `/api/attachments/${copy.id}/download`, { projectId, headers: bearer(tokens.hr) })
  assert.equal(downloadDenied.status, 403)
  const downloadOutOfScope = await api(authServer.baseUrl, `/api/attachments/${copy.id}/download`, { projectId: 'PR-2026-014', headers: bearer(tokens.safetyManager) })
  assert.equal(downloadOutOfScope.status, 404)

  const secondDoc = await api(authServer.baseUrl, '/api/legal-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyManager),
    body: { title: 'Environmental Clearance Amendment', category: 'Safety Compliance', party: 'SEIAA', issueDate: '2026-02-18', expiryDate: '2027-02-17', confidentiality: 'Internal' },
  })
  assert.equal(secondDoc.status, 201)
  const secondId = secondDoc.data.document.id
  const copied = await api(authServer.baseUrl, `/api/legal-documents/${secondId}/attachments/copy`, {
    method: 'POST', projectId, headers: bearer(tokens.safetyManager), body: { attachmentId: copy.id, label: 'Cross-reference copy' },
  })
  assert.equal(copied.status, 201)
  assert.equal(copied.data.document.attachments.length, 1)
  assert.equal(copied.data.document.attachments[0].label, 'Cross-reference copy')
  const copiedDownload = await fetch(`${authServer.baseUrl}/api/attachments/${copied.data.document.attachments[0].id}/download`, {
    headers: { 'x-project-id': projectId, ...bearer(tokens.admin) },
  })
  assert.equal(copiedDownload.status, 200)
  assert.match(copiedDownload.headers.get('content-disposition'), /^attachment;/)
  assert.deepEqual(Buffer.from(await copiedDownload.arrayBuffer()), pdfBytes)

  const legalSearch = await api(authServer.baseUrl, '/api/legal-documents?q=Pollution&year=2025&month=11&sort=title', { projectId, headers: bearer(tokens.safetyOfficer) })
  assert.equal(legalSearch.status, 200)
  assert.equal(legalSearch.data.documents.length, 1)
  assert.equal(legalSearch.data.documents[0].id, legalId)
  assert.equal(legalSearch.data.canManage, true)
  assert.equal(legalSearch.data.canDelete, false)
  const sortedOldest = await api(authServer.baseUrl, '/api/legal-documents?sort=oldest', { projectId, headers: bearer(tokens.safetyOfficer) })
  assert.equal(sortedOldest.data.documents[0].createdAt <= sortedOldest.data.documents[1].createdAt, true)
  const expiryFilter = await api(authServer.baseUrl, '/api/legal-documents?expiry=expiring', { projectId, headers: bearer(tokens.safetyOfficer) })
  assert.ok(expiryFilter.data.documents.some((doc) => doc.title.includes('Contractor Labour Licence')))
  assert.ok(expiryFilter.data.summary.copies >= 2)

  const badPatch = await api(authServer.baseUrl, `/api/legal-documents/${legalId}`, { method: 'PATCH', projectId, headers: bearer(tokens.safetyOfficer), body: { expiryDate: '2024-01-01' } })
  assert.equal(badPatch.status, 400)
  const patchedLegal = await api(authServer.baseUrl, `/api/legal-documents/${legalId}`, { method: 'PATCH', projectId, headers: bearer(tokens.safetyOfficer), body: { version: '1.3', notes: 'Revised operating consent copy attached.' } })
  assert.equal(patchedLegal.status, 200)
  assert.equal(patchedLegal.data.document.version, '1.3')
  const removedCopy = await api(authServer.baseUrl, `/api/legal-documents/${secondId}/attachments/${copied.data.document.attachments[0].id}`, { method: 'DELETE', projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(removedCopy.status, 200)
  assert.equal(removedCopy.data.document.attachments.length, 0)
  const officerDelete = await api(authServer.baseUrl, `/api/legal-documents/${legalId}`, { method: 'DELETE', projectId, headers: bearer(tokens.safetyOfficer) })
  assert.equal(officerDelete.status, 403)
  const managerDelete = await api(authServer.baseUrl, `/api/legal-documents/${secondId}`, { method: 'DELETE', projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(managerDelete.status, 200)
  const afterLegalDelete = await api(authServer.baseUrl, '/api/legal-documents?q=Environmental', { projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(afterLegalDelete.data.documents.length, 0)

  // ---------- Induction documents: contractor uploads, screening with details & timestamps ----------
  const contractorIncidentDenied = await api(authServer.baseUrl, '/api/records?type=incident', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(contractorIncidentDenied.status, 403)
  const contractorWorkerCreate = await api(authServer.baseUrl, '/api/records', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { module: 'Workforce', type: 'worker', name: 'Contractor cannot create', owner: 'Rajesh Kumar', status: 'Draft', date: '2026-12-20' },
  })
  assert.equal(contractorWorkerCreate.status, 403)
  const inductionList = await api(authServer.baseUrl, '/api/induction-documents', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(inductionList.status, 200)
  assert.equal(inductionList.data.canUpload, true)
  assert.equal(inductionList.data.canReview, false)
  assert.ok(inductionList.data.workers.length >= 3)
  assert.ok(inductionList.data.documentTypes.includes('Medical Fitness'))
  const arunWorker = inductionList.data.workers.find((worker) => worker.code === 'WRK-08421')
  assert.ok(arunWorker)
  assert.ok(arunWorker.inductionRef.length > 0)
  const inductionQualityDenied = await api(authServer.baseUrl, '/api/induction-documents', { projectId, headers: bearer(tokens.quality) })
  assert.equal(inductionQualityDenied.status, 403)
  const inductionUploadDenied = await api(authServer.baseUrl, '/api/induction-documents', {
    method: 'POST', projectId, headers: bearer(tokens.gate),
    body: { workerId: arunWorker.id, documentType: 'ID Proof', fileName: 'id.pdf', dataBase64: pdfBytes.toString('base64') },
  })
  assert.equal(inductionUploadDenied.status, 403)
  const inductionBadType = await api(authServer.baseUrl, '/api/induction-documents', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { workerId: arunWorker.id, documentType: 'Selfie', fileName: 'id.pdf', dataBase64: pdfBytes.toString('base64') },
  })
  assert.equal(inductionBadType.status, 400)
  const inductionBadWorker = await api(authServer.baseUrl, '/api/induction-documents', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { workerId: 'missing-worker-id', documentType: 'ID Proof', fileName: 'id.pdf', dataBase64: pdfBytes.toString('base64') },
  })
  assert.equal(inductionBadWorker.status, 404)

  const medicalBytes = Buffer.from('%PDF-1.4\nArun Kumar medical fitness certificate\n%%EOF\n', 'utf8')
  const uploaded = await api(authServer.baseUrl, '/api/induction-documents', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { workerId: arunWorker.id, documentType: 'Medical Fitness', title: 'Medical fitness certificate — Arun Kumar', notes: 'Issued by site occupational health centre.', fileName: 'Arun_Kumar_Medical_Fitness.pdf', dataBase64: medicalBytes.toString('base64'), label: 'Medical fitness' },
  })
  assert.equal(uploaded.status, 201)
  const inductionDoc = uploaded.data.document
  assert.equal(inductionDoc.workerId, arunWorker.id)
  assert.equal(inductionDoc.workerCode, 'WRK-08421')
  assert.equal(inductionDoc.workerName, 'Arun Kumar')
  assert.equal(inductionDoc.contractor, 'Metro Contractors')
  assert.equal(inductionDoc.documentType, 'Medical Fitness')
  assert.equal(inductionDoc.reviewStatus, 'Pending review')
  assert.equal(inductionDoc.uploadedBy, 'contractor')
  assert.equal(inductionDoc.uploaderName, 'Rajesh Kumar')
  assert.equal(inductionDoc.uploaderRole, 'contractor')
  assert.ok(inductionDoc.createdAt)
  assert.equal(inductionDoc.reviewedAt, null)
  assert.equal(inductionDoc.inductionRef, arunWorker.inductionRef)
  assert.equal(inductionDoc.attachments.length, 1)
  const inductionAttachment = inductionDoc.attachments[0]
  assert.equal(inductionAttachment.fileName, 'Arun_Kumar_Medical_Fitness.pdf')
  assert.equal(inductionAttachment.sizeBytes, medicalBytes.length)
  assert.equal(inductionAttachment.uploaderRole, 'contractor')

  const contractorDownload = await fetch(`${authServer.baseUrl}/api/attachments/${inductionAttachment.id}/download`, { headers: { 'x-project-id': projectId, ...bearer(tokens.contractor) } })
  assert.equal(contractorDownload.status, 200)
  assert.deepEqual(Buffer.from(await contractorDownload.arrayBuffer()), medicalBytes)
  const outsiderDownload = await api(authServer.baseUrl, `/api/attachments/${inductionAttachment.id}/download`, { projectId, headers: bearer(tokens.quality) })
  assert.equal(outsiderDownload.status, 403)

  const contractorReview = await api(authServer.baseUrl, `/api/induction-documents/${inductionDoc.id}/review`, {
    method: 'PATCH', projectId, headers: bearer(tokens.contractor), body: { decision: 'Verified' },
  })
  assert.equal(contractorReview.status, 403)
  const rejectWithoutNote = await api(authServer.baseUrl, `/api/induction-documents/${inductionDoc.id}/review`, {
    method: 'PATCH', projectId, headers: bearer(tokens.safetyOfficer), body: { decision: 'Rejected', notes: '' },
  })
  assert.equal(rejectWithoutNote.status, 400)
  const screened = await api(authServer.baseUrl, `/api/induction-documents/${inductionDoc.id}/review`, {
    method: 'PATCH', projectId, headers: bearer(tokens.safetyOfficer), body: { decision: 'Verified', notes: 'Signature and fitness validity checked.' },
  })
  assert.equal(screened.status, 200)
  assert.equal(screened.data.document.reviewStatus, 'Verified')
  assert.equal(screened.data.document.reviewedBy, 'safety.officer')
  assert.equal(screened.data.document.reviewedByName, 'Meera S.')
  assert.equal(screened.data.document.reviewNotes, 'Signature and fitness validity checked.')
  assert.ok(screened.data.document.reviewedAt)
  assert.ok(screened.data.document.reviewedAt >= inductionDoc.createdAt)
  const screenedList = await api(authServer.baseUrl, '/api/induction-documents?status=Verified&q=Medical', { projectId, headers: bearer(tokens.hr) })
  assert.equal(screenedList.status, 200)
  assert.equal(screenedList.data.canReview, true)
  assert.equal(screenedList.data.documents.length, 1)
  assert.equal(screenedList.data.documents[0].reviewedByName, 'Meera S.')
  assert.equal(screenedList.data.summary.verified, 1)
  const rejectedScreening = await api(authServer.baseUrl, `/api/induction-documents/${inductionDoc.id}/review`, {
    method: 'PATCH', projectId, headers: bearer(tokens.hr), body: { decision: 'Rejected', notes: 'Validity page missing.' },
  })
  assert.equal(rejectedScreening.status, 200)
  assert.equal(rejectedScreening.data.document.reviewStatus, 'Rejected')
  assert.equal(rejectedScreening.data.document.reviewNotes, 'Validity page missing.')
  const resetScreening = await api(authServer.baseUrl, `/api/induction-documents/${inductionDoc.id}/review`, {
    method: 'PATCH', projectId, headers: bearer(tokens.safetyManager), body: { decision: 'Pending review' },
  })
  assert.equal(resetScreening.status, 200)
  assert.equal(resetScreening.data.document.reviewStatus, 'Pending review')
  assert.equal(resetScreening.data.document.reviewedAt, null)
  const contractorDeleteDenied = await api(authServer.baseUrl, `/api/induction-documents/${inductionDoc.id}`, { method: 'DELETE', projectId, headers: bearer(tokens.contractor) })
  assert.equal(contractorDeleteDenied.status, 403)

  // ---------- Downloads library uploads per section ----------
  const downloadsList = await api(authServer.baseUrl, '/api/download-documents?sectionId=checklists', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(downloadsList.status, 200)
  assert.deepEqual(downloadsList.data.documents, [])
  assert.equal(downloadsList.data.canUpload, false)
  assert.equal(downloadsList.data.canDelete, false)
  const downloadsBadSection = await api(authServer.baseUrl, '/api/download-documents?sectionId=not-a-section', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(downloadsBadSection.status, 400)

  const checklistPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')
  const permitSheet = Buffer.from('PK\u0003\u0004 pretend xlsx checklist bytes', 'utf8')
  for (const [label, token] of [['hr', tokens.hr], ['gate', tokens.gate], ['contractor', tokens.contractor], ['quality', tokens.quality]]) {
    const denied = await api(authServer.baseUrl, '/api/download-documents', {
      method: 'POST', projectId, headers: bearer(token),
      body: { sectionId: 'checklists', fileName: `${label}.pdf`, dataBase64: checklistPdf.toString('base64') },
    })
    assert.equal(denied.status, 403, `${label} should not upload downloads documents`)
  }
  const uploadInvalidSection = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { sectionId: 'unknown', fileName: 'check.pdf', dataBase64: checklistPdf.toString('base64') },
  })
  assert.equal(uploadInvalidSection.status, 400)
  const uploadBadType = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { sectionId: 'checklists', fileName: 'payload.exe', dataBase64: checklistPdf.toString('base64') },
  })
  assert.equal(uploadBadType.status, 400)
  const uploadEmpty = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { sectionId: 'checklists', fileName: 'empty.pdf', dataBase64: '' },
  })
  assert.equal(uploadEmpty.status, 400)
  const uploadLongTitle = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { sectionId: 'checklists', title: 'x'.repeat(161), fileName: 'check.pdf', dataBase64: checklistPdf.toString('base64') },
  })
  assert.equal(uploadLongTitle.status, 400)
  const uploadAllProjects = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId: 'all', headers: bearer(tokens.safetyOfficer),
    body: { sectionId: 'checklists', fileName: 'check.pdf', dataBase64: checklistPdf.toString('base64') },
  })
  assert.equal(uploadAllProjects.status, 409)

  const uploadedChecklist = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { sectionId: 'checklists', title: 'Gondola daily checklist', description: 'Blank checklist for site use', fileName: 'Gondola_Checklist.pdf', dataBase64: checklistPdf.toString('base64') },
  })
  assert.equal(uploadedChecklist.status, 201)
  const checklistDoc = uploadedChecklist.data.document
  assert.equal(checklistDoc.sectionId, 'checklists')
  assert.equal(checklistDoc.projectId, projectId)
  assert.equal(checklistDoc.title, 'Gondola daily checklist')
  assert.equal(checklistDoc.description, 'Blank checklist for site use')
  assert.equal(checklistDoc.fileName, 'Gondola_Checklist.pdf')
  assert.equal(checklistDoc.mimeType, 'application/pdf')
  assert.equal(checklistDoc.sizeBytes, checklistPdf.length)
  assert.equal(checklistDoc.uploadedBy, 'safety.officer')
  assert.equal(checklistDoc.uploaderName, 'Meera S.')
  assert.equal(checklistDoc.uploaderRole, 'safety_officer')
  assert.equal('attachmentId' in checklistDoc, false)

  const uploadedPermit = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyManager),
    body: { sectionId: 'work-permits', fileName: 'Lifting_Permit_Template.xlsx', dataBase64: permitSheet.toString('base64') },
  })
  assert.equal(uploadedPermit.status, 201)
  const permitDoc = uploadedPermit.data.document
  assert.equal(permitDoc.sectionId, 'work-permits')
  assert.equal(permitDoc.title, 'Lifting Permit Template')
  assert.equal(permitDoc.description, '')
  assert.equal(permitDoc.mimeType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

  const checklistsOnly = await api(authServer.baseUrl, '/api/download-documents?sectionId=checklists', { projectId, headers: bearer(tokens.hr) })
  assert.equal(checklistsOnly.status, 200)
  assert.deepEqual(checklistsOnly.data.documents.map((doc) => doc.id), [checklistDoc.id])
  assert.equal(checklistsOnly.data.canUpload, false)
  const permitsOnly = await api(authServer.baseUrl, '/api/download-documents?sectionId=work-permits', { projectId, headers: bearer(tokens.contractor) })
  assert.deepEqual(permitsOnly.data.documents.map((doc) => doc.id), [permitDoc.id])
  const allUploads = await api(authServer.baseUrl, '/api/download-documents', { projectId, headers: bearer(tokens.admin) })
  assert.deepEqual(new Set(allUploads.data.documents.map((doc) => doc.id)), new Set([checklistDoc.id, permitDoc.id]))
  assert.equal(allUploads.data.canUpload, true)
  assert.equal(allUploads.data.canDelete, true)
  const otherProjectUploads = await api(authServer.baseUrl, '/api/download-documents', { projectId: 'PR-2026-014', headers: bearer(tokens.safetyManager) })
  assert.equal(otherProjectUploads.status, 200)
  assert.equal(otherProjectUploads.data.documents.length, 0)

  const pdfDownload = await fetch(`${authServer.baseUrl}/api/download-documents/${checklistDoc.id}/download?disposition=inline`, {
    headers: { 'x-project-id': projectId, ...bearer(tokens.hr) },
  })
  assert.equal(pdfDownload.status, 200)
  assert.equal(pdfDownload.headers.get('content-type'), 'application/pdf')
  assert.match(pdfDownload.headers.get('content-disposition'), /^inline; filename="Gondola_Checklist.pdf"/)
  assert.deepEqual(Buffer.from(await pdfDownload.arrayBuffer()), checklistPdf)
  const sheetDownload = await fetch(`${authServer.baseUrl}/api/download-documents/${permitDoc.id}/download?disposition=inline`, {
    headers: { 'x-project-id': projectId, ...bearer(tokens.contractor) },
  })
  assert.equal(sheetDownload.status, 200)
  assert.equal(sheetDownload.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.match(sheetDownload.headers.get('content-disposition'), /^attachment; filename="Lifting_Permit_Template.xlsx"/)
  assert.deepEqual(Buffer.from(await sheetDownload.arrayBuffer()), permitSheet)
  const downloadOutOfScopeDoc = await fetch(`${authServer.baseUrl}/api/download-documents/${checklistDoc.id}/download`, {
    headers: { 'x-project-id': 'PR-2026-014', ...bearer(tokens.safetyManager) },
  })
  assert.equal(downloadOutOfScopeDoc.status, 404)
  const downloadMissingDoc = await fetch(`${authServer.baseUrl}/api/download-documents/no-such-doc/download`, {
    headers: { 'x-project-id': projectId, ...bearer(tokens.safetyManager) },
  })
  assert.equal(downloadMissingDoc.status, 404)

  const officerDeleteDenied = await api(authServer.baseUrl, `/api/download-documents/${checklistDoc.id}`, { method: 'DELETE', projectId, headers: bearer(tokens.safetyOfficer) })
  assert.equal(officerDeleteDenied.status, 403)
  const deleteAllProjects = await api(authServer.baseUrl, `/api/download-documents/${checklistDoc.id}`, { method: 'DELETE', projectId: 'all', headers: bearer(tokens.safetyManager) })
  assert.equal(deleteAllProjects.status, 409)
  const deleteOutOfScope = await api(authServer.baseUrl, `/api/download-documents/${checklistDoc.id}`, { method: 'DELETE', projectId: 'PR-2026-014', headers: bearer(tokens.safetyManager) })
  assert.equal(deleteOutOfScope.status, 404)
  const deletedChecklist = await api(authServer.baseUrl, `/api/download-documents/${checklistDoc.id}`, { method: 'DELETE', projectId, headers: bearer(tokens.safetyManager) })
  assert.equal(deletedChecklist.status, 200)
  const afterChecklistDelete = await api(authServer.baseUrl, '/api/download-documents?sectionId=checklists', { projectId, headers: bearer(tokens.safetyOfficer) })
  assert.deepEqual(afterChecklistDelete.data.documents, [])
  const deletedDownload = await fetch(`${authServer.baseUrl}/api/download-documents/${checklistDoc.id}/download`, {
    headers: { 'x-project-id': projectId, ...bearer(tokens.safetyManager) },
  })
  assert.equal(deletedDownload.status, 404)
  const adminDeletesPermit = await api(authServer.baseUrl, `/api/download-documents/${permitDoc.id}`, { method: 'DELETE', projectId, headers: bearer(tokens.admin) })
  assert.equal(adminDeletesPermit.status, 200)

  // Audit trail records the workforce-control actions for roles that have the matching capability.
  const audit = await api(authServer.baseUrl, '/api/audit?limit=200', { projectId, headers: bearer(tokens.admin) })
  const auditActions = audit.data.events.map((event) => event.action)
  for (const expected of ['staff_created', 'staff_checked_in', 'staff_checked_out', 'security_team_added', 'security_team_removed', 'id_card_rejected', 'id_card_approved', 'id_card_reset', 'legal_document_stored', 'legal_copy_attached', 'induction_document_uploaded', 'induction_document_screened', 'download_document_uploaded', 'download_document_deleted']) {
    assert.ok(auditActions.includes(expected), `audit includes ${expected}`)
  }
  const safetyAudit = await api(authServer.baseUrl, '/api/audit?limit=200', { projectId, headers: bearer(tokens.safetyManager) })
  assert.ok(safetyAudit.data.events.some((event) => event.action === 'id_card_rejected'))
  assert.ok(safetyAudit.data.events.some((event) => event.action === 'legal_document_stored'))
  const contractorAudit = await api(authServer.baseUrl, '/api/audit?limit=200', { projectId, headers: bearer(tokens.contractor) })
  assert.ok(contractorAudit.data.events.some((event) => event.action === 'induction_document_uploaded' && event.actorId === 'contractor'))

  const removedInduction = await api(authServer.baseUrl, `/api/induction-documents/${inductionDoc.id}`, { method: 'DELETE', projectId, headers: bearer(tokens.safetyOfficer) })
  assert.equal(removedInduction.status, 200)
  const afterInductionDelete = await api(authServer.baseUrl, '/api/induction-documents?q=Medical', { projectId, headers: bearer(tokens.contractor) })
  assert.equal(afterInductionDelete.data.documents.length, 0)
})

test('Biggie searches uploaded Downloads documents, answers from their extracted text and returns usable references', async () => {
  const projectId = 'PR-2026-001'
  const tokenFor = async (username) => {
    const login = await loginAs(authServer.baseUrl, username)
    assert.equal(login.status, 200, `${username} should sign in`)
    return login.data.token
  }
  const tokens = {
    safetyManager: await tokenFor('safety.manager'), safetyOfficer: await tokenFor('safety.officer'),
    hr: await tokenFor('hr.manager'), contractor: await tokenFor('contractor'),
  }
  const reportText = Buffer.from(
    'Monthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180\nOpen: 20\nTraining sessions: 14\nToolbox talks: 32\nAverage manpower: 140',
    'utf8',
  )
  const reportUpload = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: {
      sectionId: 'monthly', title: 'Monthly Safety Report November 2026', description: 'November monthly safety report',
      fileName: 'Monthly_Safety_Report_Nov_2026.txt', dataBase64: reportText.toString('base64'),
    },
  })
  assert.equal(reportUpload.status, 201)
  const reportDoc = reportUpload.data.document
  assert.equal(reportDoc.mimeType, 'text/plain')
  for (const hidden of ['text', 'extractedText', 'extracted_text', 'textFormat', 'textNote', 'extractionNote', 'attachmentId']) {
    assert.equal(hidden in reportDoc, false, `upload response omits ${hidden}`)
  }

  const scanPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')
  const scanUpload = await api(authServer.baseUrl, '/api/download-documents', {
    method: 'POST', projectId, headers: bearer(tokens.safetyOfficer),
    body: { sectionId: 'monthly', title: 'October 2026 scan', description: 'Scanned monthly report', fileName: 'October_2026_scan.pdf', dataBase64: scanPdf.toString('base64') },
  })
  assert.equal(scanUpload.status, 201)
  const scanDoc = scanUpload.data.document

  const list = await api(authServer.baseUrl, '/api/download-documents?sectionId=monthly', { projectId, headers: bearer(tokens.hr) })
  assert.equal(list.status, 200)
  assert.deepEqual(new Set(list.data.documents.map((doc) => doc.id)), new Set([reportDoc.id, scanDoc.id]))
  for (const doc of list.data.documents) {
    for (const hidden of ['attachmentId', 'text', 'extractedText', 'extracted_text', 'textFormat', 'textNote']) {
      assert.equal(hidden in doc, false, `list omits ${hidden}`)
    }
  }

  // An HR manager cannot upload downloads documents but can ask Biggie, which reads the uploaded report's text.
  const contentQuestion = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.hr),
    body: { message: 'What does the uploaded monthly report say about total observations and closed', language: 'en' },
  })
  assert.equal(contentQuestion.status, 200)
  const answer = contentQuestion.data.reply
  assert.match(answer.content, /^From the uploaded document "Monthly Safety Report November 2026" \(Monthly_Safety_Report_Nov_2026\.txt\):/)
  assert.match(answer.content, /Total observations: 200/)
  assert.match(answer.content, /Closed: 180/)
  assert.equal(answer.meta.context.intent, 'document')
  assert.equal(answer.meta.steps[0].kind, 'document')
  const reference = answer.meta.references[0]
  assert.equal(reference.kind, 'document')
  assert.equal(reference.documentId, reportDoc.id)
  assert.equal(reference.fileName, 'Monthly_Safety_Report_Nov_2026.txt')
  assert.equal(reference.mimeType, 'text/plain')
  assert.equal(reference.sectionId, 'monthly')
  assert.ok(answer.meta.suggestedActions.some((action) => action.action === 'navigate' && action.target === 'downloads-monthly'))

  // The reference opens the stored file through the existing document endpoint, in any signed-in role's project scope.
  const opened = await fetch(`${authServer.baseUrl}/api/download-documents/${reference.documentId}/download?disposition=inline`, {
    headers: { 'x-project-id': projectId, ...bearer(tokens.contractor) },
  })
  assert.equal(opened.status, 200)
  assert.equal(opened.headers.get('content-type'), 'text/plain')
  assert.deepEqual(Buffer.from(await opened.arrayBuffer()), reportText)

  // "I need the monthly safety report" resolves by title/section, never needing the exact file name.
  const handover = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { message: 'I need the monthly safety report', language: 'en' },
  })
  assert.equal(handover.status, 200)
  const handoverReply = handover.data.reply
  assert.equal(handoverReply.meta.context.intent, 'document')
  assert.equal(handoverReply.meta.context.mode, 'handover')
  assert.equal(handoverReply.meta.references[0].documentId, reportDoc.id)
  assert.match(handoverReply.content, /Monthly Safety Report November 2026 — Monthly_Safety_Report_Nov_2026\.txt/)
  assert.match(handoverReply.content, /Use Open to preview it, or Download to save a copy\./)

  // A follow-up in the same conversation hands over the same document.
  const sendThis = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { conversationId: handover.data.conversation.id, message: 'Send me this document', language: 'en' },
  })
  assert.equal(sendThis.status, 200)
  assert.equal(sendThis.data.reply.meta.references[0].documentId, reportDoc.id)
  assert.match(sendThis.data.reply.content, /Use Open to preview it, or Download to save a copy\./)

  // Search by words inside the file rather than its name.
  const byContent = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.hr),
    body: { message: 'I need a document about toolbox talks', language: 'en' },
  })
  assert.equal(byContent.status, 200)
  assert.equal(byContent.data.reply.meta.references[0].documentId, reportDoc.id)

  // A scanned PDF has no text layer: Biggie says it could not read the text and still returns the file to open.
  const scan = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { message: 'Summarise the October scan', language: 'en' },
  })
  assert.equal(scan.status, 200)
  assert.match(scan.data.reply.content, /could not read its text: This PDF has no readable text layer \(it may be a scan or image\)\./)
  assert.match(scan.data.reply.content, /You can still open or download the file below\./)
  assert.equal(scan.data.reply.meta.references[0].documentId, scanDoc.id)
  assert.equal(scan.data.reply.meta.steps[0].kind, 'document')

  // Project scope: the same question in another project does not see this project's uploads.
  const otherProject = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId: 'PR-2026-014', headers: bearer(tokens.safetyManager),
    body: { message: 'What does the uploaded monthly report say about total observations', language: 'en' },
  })
  assert.equal(otherProject.status, 200)
  assert.match(otherProject.data.reply.content, /^No documents have been uploaded to this project's Downloads library yet\. Upload the file in Downloads → Monthly Reporting, then ask me again\./)
  assert.deepEqual(otherProject.data.reply.meta.references ?? [], [])
  assert.equal(otherProject.data.reply.meta.steps[0].kind, 'document')
  assert.ok(otherProject.data.reply.meta.suggestedActions.some((action) => action.action === 'navigate' && action.target === 'downloads-monthly'))

  // Static built-in Downloads forms are handed over with a direct Open/Download URL, in every project.
  const confinedUrl = '/downloads/work-permits/CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf'
  for (const message of ['Show me the confined space permit', 'Show me the confindd space permit']) {
    const staticPermit = await api(authServer.baseUrl, '/api/ai/chat', {
      method: 'POST', projectId, headers: bearer(tokens.contractor),
      body: { message, language: 'en' },
    })
    assert.equal(staticPermit.status, 200, message)
    const reply = staticPermit.data.reply
    assert.equal(reply.meta.context.intent, 'document', message)
    assert.equal(reply.meta.context.mode, 'handover', message)
    assert.equal(reply.meta.references.length, 1, message)
    assert.equal(reply.meta.references[0].kind, 'document', message)
    assert.equal(reply.meta.references[0].title, 'Confined Space Work Permit', message)
    assert.equal(reply.meta.references[0].url, confinedUrl, message)
    assert.equal(reply.meta.references[0].documentId, undefined, message)
    assert.match(reply.content, /^I found this Downloads document in Work Permits:/, message)
    assert.match(reply.content, /Use Open to preview it, or Download to save a copy\./, message)
  }
  const otherStatic = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId: 'PR-2026-014', headers: bearer(tokens.safetyManager),
    body: { message: 'Show the confined space permit PDF', language: 'en' },
  })
  assert.equal(otherStatic.status, 200)
  assert.equal(otherStatic.data.reply.meta.references[0].url, confinedUrl)
  assert.equal(otherStatic.data.reply.meta.references[0].documentId, undefined)
  const otherListing = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId: 'PR-2026-014', headers: bearer(tokens.safetyManager),
    body: { message: 'Show me the uploaded documents', language: 'en' },
  })
  assert.equal(otherListing.status, 200)
  assert.match(otherListing.data.reply.content, /^No documents have been uploaded to this project's Downloads library yet\./)
  assert.deepEqual(otherListing.data.reply.meta.references ?? [], [])

  // Built-in COSHH and monthly spreadsheets are searchable too, while an explicit "uploaded" request never falls back to them.
  const coshhBuiltin = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { message: 'Send me the COSHH assessment', language: 'en' },
  })
  assert.equal(coshhBuiltin.status, 200)
  assert.equal(coshhBuiltin.data.reply.meta.references[0].title, 'COSHH Risk Assessment Sheet')
  assert.equal(coshhBuiltin.data.reply.meta.references[0].url, '/downloads/coshh/COSHH_ASSESSMENT_SHEET.xlsx')
  assert.equal(coshhBuiltin.data.reply.meta.references[0].documentId, undefined)
  const missingUpload = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { message: 'Send me the uploaded COSHH assessment', language: 'en' },
  })
  assert.equal(missingUpload.status, 200)
  assert.match(missingUpload.data.reply.content, /^I could not find an uploaded document matching that request in Hazardous Substances \(COSHH\) for this project\./)
  assert.deepEqual(missingUpload.data.reply.meta.references ?? [], [])
  const dataSheet = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { message: 'What does the monthly safety data sheet say about man-hours?', language: 'en' },
  })
  assert.equal(dataSheet.status, 200)
  assert.equal(dataSheet.data.reply.meta.context.mode, 'content')
  assert.match(dataSheet.data.reply.content, /^From the Downloads document "Monthly Project Safety Data Sheet – Dec 2026" \(CG-ORG-SFT-F-42-02_Monthly_Project_Safety_Data_Sheet_Dec\.xlsm\):/)
  assert.equal(dataSheet.data.reply.meta.references[0].url, '/downloads/monthly/CG-ORG-SFT-F-42-02_Monthly_Project_Safety_Data_Sheet_Dec.xlsm')
  assert.equal(dataSheet.data.reply.meta.references[0].documentId, undefined)
  const liveQuestion = await api(authServer.baseUrl, '/api/ai/chat', {
    method: 'POST', projectId, headers: bearer(tokens.contractor),
    body: { message: 'Show open permits', language: 'en' },
  })
  assert.equal(liveQuestion.status, 200)
  assert.notEqual(liveQuestion.data.reply.meta.context?.intent, 'document')
})

test('WhatsApp health shows whether Meta accepts the token, where it delivers, and the free replies used this month', async () => {
  const projectId = 'PR-2026-001'
  const lookups = () => mockGraph.requests.filter((request) => request.method === 'GET' && request.url.includes('?fields='))
  const first = await api(whatsappServer.baseUrl, '/api/whatsapp/health?refresh=1', { projectId })
  assert.equal(first.status, 200)
  assert.equal(first.data.meta.state, 'ok')
  assert.equal(first.data.meta.number, '+15550001234')
  assert.equal(first.data.meta.name, 'SANTRA Test')
  assert.equal(first.data.meta.testNumber, true)
  assert.equal(first.data.meta.deliveringTo, 'https://sentrava.example/api/whatsapp/webhook')
  assert.match(lookups().at(-1).url, /\/1234567890\?fields=display_phone_number,verified_name,webhook_configuration$/)
  assert.equal(lookups().at(-1).authorization, 'Bearer test-access-token')
  assert.equal(first.data.freeTier.limit, 1000)
  assert.equal(first.data.freeTier.remaining, 1000 - first.data.freeTier.used)
  assert.match(first.data.freeTier.resetsOn, /^\d{4}-\d{2}-01$/)

  // Every reply handed to Meta counts toward the monthly free tier; the Meta lookup itself is cached.
  const lookupsBefore = lookups().length
  const textsBefore = graphTexts().length
  await askWhatsApp(whatsappServer.baseUrl, RULES_PHONE_ID, { from: '919876543210', id: 'wamid.free-tier-1', text: 'Show observation register' })
  const second = await api(whatsappServer.baseUrl, '/api/whatsapp/health', { projectId })
  assert.equal(second.data.freeTier.used - first.data.freeTier.used, graphTexts().length - textsBefore)
  assert.ok(second.data.freeTier.used > first.data.freeTier.used)
  assert.equal(lookups().length, lookupsBefore, 'a cached health check does not call Meta again')

  // An expired token is reported plainly, with Meta's own message.
  const expired = await startServer('whatsapp-expired-token', {
    WHATSAPP_ACCESS_TOKEN: 'expired-token',
    WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_API_BASE_URL: `http://127.0.0.1:${mockGraphServer.address().port}`,
  })
  try {
    const health = await api(expired.baseUrl, '/api/whatsapp/health', { projectId })
    assert.equal(health.status, 200)
    assert.equal(health.data.meta.state, 'token_invalid')
    assert.match(health.data.meta.message, /Session has expired/)
  } finally {
    expired.stop()
  }
})

test('a public demo lists the demo accounts on the sign-in page and still requires a session', async () => {
  const demo = await startServer('public-demo', { SENTRAVA_AUTH_REQUIRED: 'true', SENTRAVA_DEMO_SIGN_IN: 'true', DEEPSEEK_API_KEY: '' })
  try {
    const demos = await api(demo.baseUrl, '/api/auth/demo-accounts')
    assert.equal(demos.status, 200)
    assert.equal(demos.data.visible, true)
    assert.equal(demos.data.signIn, true)
    assert.equal(demos.data.accounts.length, 9)
    const anonymous = await api(demo.baseUrl, '/api/context', { projectId: 'PR-2026-001' })
    assert.equal(anonymous.status, 401)
    const login = await loginAs(demo.baseUrl, 'admin')
    assert.equal(login.status, 200)
  } finally {
    demo.stop()
  }
})
