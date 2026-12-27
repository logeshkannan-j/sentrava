import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { autoWebhookEnabled, pointMetaAt, resolvePublicly, tunnelAnswers } from './meta-webhook.mjs'

// One local server plays both sides: Meta's Graph API and the public tunnel to SANTRA's webhook listener.
const mock = { requests: [], phoneOverride: null, tunnel: 'up', failuresLeft: 0 }
let server
let base

before(async () => {
  server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const url = new URL(request.url, 'http://mock')
    const body = raw ? JSON.parse(raw) : null
    const json = (status, data) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(data))
    }
    if (url.pathname === '/api/whatsapp/webhook') {
      // SANTRA answers a bare GET with its own 403 JSON; a disconnected quick tunnel is Cloudflare's 530 HTML page.
      if (mock.tunnel === 'up') return json(403, { error: 'Webhook verification failed.' })
      response.writeHead(530, { 'content-type': 'text/html' })
      response.end('<html><body>Error 1033</body></html>')
      return
    }
    if (url.pathname === '/verify-token-missing') return json(503, { error: 'WHATSAPP_VERIFY_TOKEN is not configured on the API server.' })
    mock.requests.push({ method: request.method, path: url.pathname, search: url.search, authorization: request.headers.authorization, body })
    if (request.headers.authorization === 'Bearer expired-token') {
      return json(401, { error: { message: 'Error validating access token: Session has expired', type: 'OAuthException', code: 190 } })
    }
    if (mock.failuresLeft > 0) {
      mock.failuresLeft -= 1
      return json(500, { error: { message: 'An unexpected error has occurred. Please retry your request later.', code: 2 } })
    }
    if (request.method === 'POST' && url.pathname === '/v21.0/9988/subscribed_apps') return json(200, { success: true })
    if (request.method === 'POST' && url.pathname === '/v21.0/555123') {
      mock.phoneOverride = body?.webhook_configuration?.override_callback_uri ?? null
      return json(200, { success: true })
    }
    if (request.method === 'GET' && url.pathname === '/v21.0/555123') {
      return json(200, { webhook_configuration: { phone_number: mock.phoneOverride, application: 'https://old.example/api/whatsapp/webhook' }, id: '555123' })
    }
    return json(404, { error: { message: `Unknown path ${url.pathname}`, code: 100 } })
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  base = `http://127.0.0.1:${server.address().port}`
})

after(() => new Promise((resolveClose) => server.close(resolveClose)))

const callback = () => `${base}/api/whatsapp/webhook`
const env = (overrides = {}) => ({
  WHATSAPP_API_BASE_URL: base,
  WHATSAPP_GRAPH_VERSION: 'v21.0',
  WHATSAPP_ACCESS_TOKEN: 'system-user-token',
  WHATSAPP_PHONE_NUMBER_ID: '555123',
  WHATSAPP_VERIFY_TOKEN: 'verify-me',
  ...overrides,
})
const recorder = () => {
  const lines = []
  return { lines, log: (line) => lines.push(line), warn: (line) => lines.push(line) }
}
const reset = () => {
  mock.requests = []
  mock.phoneOverride = null
  mock.tunnel = 'up'
  mock.failuresLeft = 0
}
const noSleep = async () => {}

test('tunnelAnswers tells SANTRA’s own answer apart from a dead tunnel', async () => {
  reset()
  assert.equal(await tunnelAnswers(callback()), true)
  assert.equal(await tunnelAnswers(`${base}/verify-token-missing`), true, 'a 503 JSON answer still comes from SANTRA')
  mock.tunnel = 'down'
  assert.equal(await tunnelAnswers(callback()), false)
  assert.equal(await tunnelAnswers('http://127.0.0.1:1/api/whatsapp/webhook', { timeoutMs: 2000 }), false)
})

test('pointMetaAt subscribes the app, sets the phone-number override with the verify token and confirms it', async () => {
  reset()
  const log = recorder()
  const result = await pointMetaAt(callback(), { env: env({ WHATSAPP_BUSINESS_ACCOUNT_ID: '9988' }), log, sleep: noSleep })
  assert.equal(result, 'updated')
  assert.equal(mock.phoneOverride, callback())
  const posts = mock.requests.filter((request) => request.method === 'POST')
  assert.deepEqual(posts.map((request) => request.path), ['/v21.0/9988/subscribed_apps', '/v21.0/555123'])
  assert.deepEqual(posts[1].body, { webhook_configuration: { override_callback_uri: callback(), verify_token: 'verify-me' } })
  assert.ok(mock.requests.every((request) => request.authorization === 'Bearer system-user-token'))
  assert.match(mock.requests.at(-1).search, /fields=webhook_configuration/)
  assert.ok(log.lines.some((line) => line.includes('✓ WhatsApp now delivers to')))
})

test('an expired access token stops at once and says how to fix it', async () => {
  reset()
  const log = recorder()
  const result = await pointMetaAt(callback(), { env: env({ WHATSAPP_ACCESS_TOKEN: 'expired-token' }), log, sleep: noSleep })
  assert.equal(result, 'token-invalid')
  assert.equal(mock.requests.length, 1, 'no retries with a rejected token')
  assert.equal(mock.phoneOverride, null)
  assert.ok(log.lines.some((line) => line.includes('System User token')))
})

test('temporary Meta errors are retried until the override is set', async () => {
  reset()
  mock.failuresLeft = 2
  const result = await pointMetaAt(callback(), { env: env(), log: recorder(), sleep: noSleep })
  assert.equal(result, 'updated')
  assert.equal(mock.requests.filter((request) => request.method === 'POST' && request.path === '/v21.0/555123').length, 3)
  assert.equal(mock.phoneOverride, callback())
})

test('a tunnel that is not answering yet is waited for, then Meta is still told', async () => {
  reset()
  mock.tunnel = 'down'
  let waits = 0
  const result = await pointMetaAt(callback(), { env: env(), log: recorder(), sleep: async () => { waits += 1 }, waitAttempts: 3 })
  assert.equal(waits, 3)
  assert.equal(result, 'updated')
})

test('missing settings, the opt-out and cancellation change nothing at Meta', async () => {
  reset()
  assert.equal(await pointMetaAt(callback(), { env: env({ WHATSAPP_VERIFY_TOKEN: '' }), log: recorder(), sleep: noSleep }), 'missing-config')
  assert.equal(await pointMetaAt(callback(), { env: env({ WHATSAPP_AUTO_WEBHOOK: 'off' }), log: recorder(), sleep: noSleep }), 'disabled')
  assert.equal(autoWebhookEnabled({ WHATSAPP_AUTO_WEBHOOK: 'OFF' }), false)
  assert.equal(autoWebhookEnabled({}), true)
  mock.tunnel = 'down'
  assert.equal(await pointMetaAt(callback(), { env: env(), log: recorder(), sleep: noSleep, isCancelled: () => true }), 'cancelled')
  assert.equal(mock.requests.length, 0)
})

/** A fetch stand-in that answers DNS-over-HTTPS questions from a table: { cloudflare, google } → JSON body or 'fail'. */
function dohFetch(table) {
  const asked = []
  const fetchImpl = async (url) => {
    asked.push(String(url))
    const which = String(url).startsWith('https://1.1.1.1/') ? 'cloudflare' : String(url).startsWith('https://8.8.8.8/') ? 'google' : 'other'
    const answer = table[which]
    if (answer === undefined || answer === 'fail') throw new Error('network down')
    return { ok: true, status: 200, json: async () => answer, headers: new Headers({ 'content-type': 'application/dns-json' }) }
  }
  return { fetchImpl, asked }
}

test('resolvePublicly asks public DNS directly and tells "not yet" apart from "cannot ask"', async () => {
  const found = dohFetch({ cloudflare: { Status: 0, Answer: [{ type: 5, data: 'alias.example.' }, { type: 1, data: '104.16.230.132' }, { type: 1, data: '104.16.231.132' }] } })
  assert.deepEqual(await resolvePublicly('brave-new-tunnel.trycloudflare.com', found), ['104.16.230.132', '104.16.231.132'])
  assert.match(found.asked[0], /^https:\/\/1\.1\.1\.1\/dns-query\?name=brave-new-tunnel\.trycloudflare\.com&type=A$/)

  const notYet = dohFetch({ cloudflare: { Status: 3, Authority: [] } })
  assert.deepEqual(await resolvePublicly('brave-new-tunnel.trycloudflare.com', notYet), [])

  const fallback = dohFetch({ cloudflare: 'fail', google: { Status: 0, Answer: [{ type: 1, data: '104.16.231.132' }] } })
  assert.deepEqual(await resolvePublicly('brave-new-tunnel.trycloudflare.com', fallback), ['104.16.231.132'])
  assert.equal(fallback.asked.length, 2)

  assert.equal(await resolvePublicly('brave-new-tunnel.trycloudflare.com', dohFetch({ cloudflare: 'fail', google: 'fail' })), null)
})

test('a quick-tunnel name that does not exist yet counts as not answering, without asking the local DNS', async () => {
  const notYet = dohFetch({ cloudflare: { Status: 3 } })
  assert.equal(await tunnelAnswers('https://brave-new-tunnel.trycloudflare.com/api/whatsapp/webhook', notYet), false)
  assert.ok(notYet.asked.every((url) => url.startsWith('https://1.1.1.1/') || url.startsWith('https://8.8.8.8/')), 'only public DNS was asked')
})
