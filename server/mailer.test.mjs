import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMailer, mailSettings } from './mailer.mjs'

/** A stand-in for the email service: records each request and answers with the status it is told to. */
function startFakeEmailApi() {
  const requests = []
  const state = { status: 201 }
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    requests.push({ method: request.method, headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') })
    response.writeHead(state.status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(state.status < 300 ? { messageId: '<test@local>' } : { code: 'unauthorized', message: 'Key not found' }))
  })
  return new Promise((resolveStart) => server.listen(0, '127.0.0.1', () => resolveStart({ server, requests, state, url: `http://127.0.0.1:${server.address().port}/v3/smtp/email` })))
}

test('email settings pick the HTTPS email service first and stay off without a sender', () => {
  assert.equal(mailSettings({}).enabled, false)
  assert.equal(mailSettings({ BREVO_API_KEY: 'key-without-sender' }).enabled, false)
  const api = mailSettings({ BREVO_API_KEY: 'k', MAIL_FROM: 'Site Safety <safety@example.org>', SMTP_HOST: 'smtp.example.org' })
  assert.equal(api.enabled, true)
  assert.equal(api.api, true)
  const smtp = mailSettings({ SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'someone@example.org', SMTP_PASS: 'abcd efgh ijkl mnop' })
  assert.equal(smtp.api, false)
  assert.equal(smtp.enabled, true)
  assert.equal(smtp.pass, 'abcdefghijklmnop')
})

test('the HTTPS email service sends with the key and sender, and a refusal falls back to the outbox', async () => {
  const fake = await startFakeEmailApi()
  const outboxDir = mkdtempSync(join(tmpdir(), 'sentrava-mailer-'))
  try {
    const lines = []
    const mailer = createMailer({
      env: { BREVO_API_KEY: 'test-key-123', BREVO_API_URL: fake.url, MAIL_FROM: 'Harbour Point Safety <safety@example.org>' },
      outboxDir, log: (line) => lines.push(line),
    })
    assert.deepEqual(mailer.status(), { enabled: true, mode: 'api', provider: 'Brevo', from: 'safety@example.org' })
    const sent = await mailer.send({ to: 'worker@example.org', subject: 'Your code', text: 'Your code is 123456', kind: 'reset-code' })
    assert.deepEqual(sent, { delivered: true, via: 'api' })
    assert.equal(fake.requests.length, 1)
    assert.equal(fake.requests[0].method, 'POST')
    assert.equal(fake.requests[0].headers['api-key'], 'test-key-123')
    assert.deepEqual(fake.requests[0].body, {
      sender: { name: 'Harbour Point Safety', email: 'safety@example.org' },
      to: [{ email: 'worker@example.org' }], subject: 'Your code', textContent: 'Your code is 123456',
    })

    fake.state.status = 401
    const refused = await mailer.send({ to: 'worker@example.org', subject: 'Your code', text: 'Your code is 654321', kind: 'reset-code' })
    assert.equal(refused.delivered, false)
    assert.equal(refused.via, 'outbox')
    assert.match(refused.error, /answered 401: Key not found/)
    assert.equal(readdirSync(outboxDir).length, 1)
    assert.ok(lines.some((line) => /could not be sent/.test(line)))
  } finally {
    await new Promise((resolveClose) => fake.server.close(resolveClose))
    rmSync(outboxDir, { recursive: true, force: true })
  }
})
