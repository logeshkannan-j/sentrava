import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const truthy = (value) => /^(1|true|yes|on)$/i.test(String(value ?? '').trim())

/**
 * Email settings from the environment (never sent to the browser):
 * SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS and MAIL_FROM.
 * The free option on your own computer is Gmail: smtp.gmail.com, port 465, a Google app password.
 * Hosts that block SMTP (Render's free plan does) use an email service over HTTPS instead:
 * BREVO_API_KEY and MAIL_FROM (a sender address you verified in Brevo). It is used first when both are set.
 */
export function mailSettings(env = process.env) {
  const host = String(env.SMTP_HOST ?? '').trim()
  const portText = String(env.SMTP_PORT ?? '').trim()
  const secureText = String(env.SMTP_SECURE ?? '').trim()
  const port = Number.isInteger(Number(portText)) && Number(portText) > 0 ? Number(portText) : (secureText ? (truthy(secureText) ? 465 : 587) : 465)
  const secure = secureText ? truthy(secureText) : port === 465
  const user = String(env.SMTP_USER ?? '').trim()
  const gmail = /(^|\.)gmail\.com$|googlemail\.com$/i.test(host)
  // Google shows app passwords in groups of four ("abcd efgh ijkl mnop"); the spaces are not part of it.
  const pass = gmail ? String(env.SMTP_PASS ?? '').replace(/\s+/g, '') : String(env.SMTP_PASS ?? '')
  const from = String(env.MAIL_FROM ?? '').trim() || (user.includes('@') ? `SENTRAVA <${user}>` : '')
  const apiKey = String(env.BREVO_API_KEY ?? '').trim()
  const apiUrl = String(env.BREVO_API_URL ?? '').trim() || 'https://api.brevo.com/v3/smtp/email'
  const api = Boolean(apiKey && from)
  return { host, port, secure, user, pass, from, gmail, api, apiKey, apiUrl, enabled: api || Boolean(host && from) }
}

function maskAddress(address) {
  const [local, domain] = String(address ?? '').split('@')
  return local && domain ? `${local.slice(0, 2)}•••@${domain}` : 'someone'
}

/**
 * Sends sign-in emails through SMTP or an HTTPS email API. Without email settings nothing fails: each message is saved as a
 * text file in the outbox folder instead (SENTRAVA_OUTBOX_DIR, default data/outbox) and one line is logged.
 */
export function createMailer({ env = process.env, outboxDir, log = (line) => console.log(line) } = {}) {
  const settings = mailSettings(env)
  let transporterPromise = null

  function status() {
    const address = settings.from.match(/<([^>]+)>/)?.[1] ?? settings.from
    return {
      enabled: settings.enabled,
      mode: settings.api ? 'api' : settings.enabled ? 'smtp' : 'outbox',
      provider: settings.api ? 'Brevo' : settings.enabled ? (settings.gmail ? 'Gmail' : settings.host) : null,
      from: settings.enabled ? address : null,
    }
  }

  async function transporter() {
    if (!transporterPromise) {
      transporterPromise = import('nodemailer').then((module) => {
        const createTransport = module.createTransport ?? module.default?.createTransport
        return createTransport({
          host: settings.host, port: settings.port, secure: settings.secure,
          auth: settings.user ? { user: settings.user, pass: settings.pass } : undefined,
          connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
        })
      }).catch((error) => {
        transporterPromise = null
        throw error
      })
    }
    return transporterPromise
  }

  /** Send one message through Brevo's HTTPS API. Throws with a short reason when it is refused. */
  async function sendThroughApi(message) {
    const named = settings.from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/)
    const sender = named ? { name: named[1].replace(/^"|"$/g, '') || 'SENTRAVA', email: named[2].trim() } : { name: 'SENTRAVA', email: settings.from }
    const response = await fetch(settings.apiUrl, {
      method: 'POST',
      headers: { 'api-key': settings.apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender, to: [{ email: message.to }], subject: message.subject, textContent: message.text,
        ...(message.html ? { htmlContent: message.html } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) return
    let detail = ''
    try { detail = String((await response.json())?.message ?? '') } catch { /* no JSON body */ }
    throw new Error(`the email service answered ${response.status}${detail ? `: ${detail}` : ''}`)
  }

  function saveToOutbox({ to, subject, text, kind = 'message' }, reason) {
    mkdirSync(outboxDir, { recursive: true })
    const stamp = new Date()
    const file = `${stamp.toISOString().replace(/[:.]/g, '-')}-${String(kind).replace(/[^a-z0-9-]/gi, '')}-${randomBytes(3).toString('hex')}.txt`
    const body = [
      `To: ${to}`,
      `From: ${settings.from || 'SENTRAVA'}`,
      `Subject: ${subject}`,
      `Date: ${stamp.toUTCString()}`,
      `Kind: ${kind}`,
      '',
      text,
    ].join('\n')
    writeFileSync(join(outboxDir, file), body, { encoding: 'utf8', mode: 0o600 })
    log(`SENTRAVA email ${reason}: saved "${subject}" for ${maskAddress(to)} in ${join(outboxDir, file)}`)
    return file
  }

  /** Resolves to { delivered, via, file?, error? }; never throws. */
  async function send(message) {
    if (!settings.enabled) {
      try {
        return { delivered: false, via: 'outbox', file: saveToOutbox(message, 'is not set up (BREVO_API_KEY or SMTP_HOST)') }
      } catch (error) {
        log(`SENTRAVA email is not set up and the outbox could not be written: ${error.message}`)
        return { delivered: false, via: 'none', error: error.message }
      }
    }
    try {
      if (settings.api) {
        await sendThroughApi(message)
        return { delivered: true, via: 'api' }
      }
      const transport = await transporter()
      await transport.sendMail({ from: settings.from, to: message.to, subject: message.subject, text: message.text, html: message.html })
      return { delivered: true, via: 'smtp' }
    } catch (error) {
      const reason = String(error?.message ?? error).split('\n')[0].slice(0, 200)
      let file
      try { file = saveToOutbox(message, `could not be sent (${reason})`) } catch { file = undefined }
      return { delivered: false, via: file ? 'outbox' : 'none', file, error: reason }
    }
  }

  return { status, send, enabled: settings.enabled }
}
