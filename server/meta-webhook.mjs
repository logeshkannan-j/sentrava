// Keeps Meta's WhatsApp webhook pointed at this PC's current public URL. The free Cloudflare quick tunnel gets a new
// URL on every start, so scripts/dev-all.mjs calls pointMetaAt() each time instead of someone pasting the URL into the
// Meta App Dashboard. It sets Meta's phone-number-level webhook override, which takes precedence over the app's
// dashboard callback URL: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/override

import { request as httpsRequest } from 'node:https'

const defaultSleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))

export function autoWebhookEnabled(env = process.env) {
  return !/^(off|false|0|no)$/i.test(String(env.WHATSAPP_AUTO_WEBHOOK ?? '').trim())
}

// Public DNS-over-HTTPS resolvers, addressed by IP so they never depend on the local router's DNS.
const PUBLIC_DNS = [
  (name) => `https://1.1.1.1/dns-query?name=${encodeURIComponent(name)}&type=A`,
  (name) => `https://8.8.8.8/resolve?name=${encodeURIComponent(name)}&type=A`,
]

/**
 * Resolve a hostname through public DNS-over-HTTPS. A brand-new quick-tunnel hostname takes a little while to exist,
 * and home routers often keep an early "does not exist" answer for many minutes, so the tunnel is checked the way
 * Meta sees it rather than through the local DNS cache. Returns IPv4 addresses ([] while the name does not exist
 * yet), or null when no public resolver could be asked.
 */
export async function resolvePublicly(hostname, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  for (const endpoint of PUBLIC_DNS) {
    try {
      const response = await fetchImpl(endpoint(hostname), { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) continue
      const data = await response.json()
      if (typeof data?.Status !== 'number') continue
      return (Array.isArray(data.Answer) ? data.Answer : []).filter((answer) => answer?.type === 1 && typeof answer.data === 'string').map((answer) => answer.data)
    } catch {
      /* try the next resolver */
    }
  }
  return null
}

/** GET an https URL through a known IP address (TLS name and Host header stay the URL's hostname). */
function getThrough(url, address, timeoutMs) {
  return new Promise((resolveProbe) => {
    const target = new URL(url)
    const probe = httpsRequest({
      host: target.hostname,
      servername: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers: { 'user-agent': 'SANTRA-tunnel-check' },
      timeout: timeoutMs,
      lookup: (_hostname, options, callback) => (options?.all ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4)),
    }, (response) => {
      response.resume()
      resolveProbe({ status: response.statusCode ?? 0, contentType: String(response.headers['content-type'] ?? '') })
    })
    probe.on('timeout', () => probe.destroy(new Error('timeout')))
    probe.on('error', () => resolveProbe(null))
    probe.end()
  })
}

/** SANTRA answers a bare GET with its own JSON (403, or 503 while the verify token is unset); Cloudflare's tunnel errors are 5xx HTML. */
const isSentravaAnswer = (status, contentType) => status > 0 && (status < 500 || contentType.includes('application/json'))

/** True when the public URL reaches SANTRA's webhook listener. */
export async function tunnelAnswers(callback, { fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  const target = new URL(callback)
  if (target.protocol === 'https:' && /\.trycloudflare\.com$/i.test(target.hostname)) {
    const addresses = await resolvePublicly(target.hostname, { fetchImpl })
    if (Array.isArray(addresses)) {
      if (!addresses.length) return false
      const result = await getThrough(callback, addresses[0], timeoutMs)
      return Boolean(result && isSentravaAnswer(result.status, result.contentType))
    }
    // No public resolver reachable: fall back to the normal resolver below.
  }
  try {
    const response = await fetchImpl(callback, { signal: AbortSignal.timeout(timeoutMs) })
    return isSentravaAnswer(response.status, String(response.headers.get('content-type') ?? ''))
  } catch {
    return false
  }
}

/** Minimal Meta Graph API client using the server's WhatsApp access token. Errors carry Meta's error code. */
export function graphClient(env = process.env, fetchImpl = fetch) {
  const base = (env.WHATSAPP_API_BASE_URL?.trim() || 'https://graph.facebook.com').replace(/\/+$/, '')
  const version = env.WHATSAPP_GRAPH_VERSION?.trim() || 'v21.0'
  const token = env.WHATSAPP_ACCESS_TOKEN?.trim() ?? ''
  return async function graph(path, { method = 'GET', body } = {}) {
    const response = await fetchImpl(`${base}/${version}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data?.error) {
      const error = new Error(String(data?.error?.message ?? `HTTP ${response.status}`))
      error.code = Number(data?.error?.code) || response.status
      throw error
    }
    return data
  }
}

/**
 * Tell Meta to deliver this phone number's WhatsApp messages to `callback`.
 * Uses WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_VERIFY_TOKEN. With WHATSAPP_BUSINESS_ACCOUNT_ID set
 * it first makes sure the app is subscribed to that account's webhooks (overrides only apply while it is).
 * WHATSAPP_AUTO_WEBHOOK=off leaves the callback URL to the person running SANTRA.
 *
 * @returns {Promise<'updated' | 'disabled' | 'missing-config' | 'token-invalid' | 'failed' | 'cancelled'>}
 */
export async function pointMetaAt(callback, {
  env = process.env,
  fetchImpl = fetch,
  sleep = defaultSleep,
  log = console,
  isCancelled = () => false,
  waitAttempts = 40,
  waitMs = 3000,
  retries = 5,
  retryMs = 5000,
} = {}) {
  if (!autoWebhookEnabled(env)) return 'disabled'
  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  const verifyToken = env.WHATSAPP_VERIFY_TOKEN?.trim()
  if (!env.WHATSAPP_ACCESS_TOKEN?.trim() || !phoneId || !verifyToken) {
    log.warn('[meta] Add WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_VERIFY_TOKEN to .env so SANTRA can give Meta this URL by itself.')
    return 'missing-config'
  }
  const graph = graphClient(env, fetchImpl)

  // A new quick tunnel needs a few seconds before it answers, and Meta may check the URL as soon as it is set.
  for (let attempt = 0; attempt < waitAttempts && !(await tunnelAnswers(callback, { fetchImpl })); attempt += 1) {
    if (isCancelled()) return 'cancelled'
    await sleep(waitMs)
  }

  const waba = env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim()
  if (waba) {
    try {
      await graph(`${encodeURIComponent(waba)}/subscribed_apps`, { method: 'POST' })
    } catch (error) {
      if (error.code === 190) return reportBadToken(log, error)
      log.warn(`[meta] Could not subscribe the app to WhatsApp Business Account ${waba}: ${error.message}`)
    }
  }

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    if (isCancelled()) return 'cancelled'
    try {
      await graph(encodeURIComponent(phoneId), {
        method: 'POST',
        body: { webhook_configuration: { override_callback_uri: callback, verify_token: verifyToken } },
      })
      const current = await graph(`${encodeURIComponent(phoneId)}?fields=webhook_configuration`).catch(() => null)
      const active = current?.webhook_configuration?.phone_number
      if (!active || active === callback) {
        log.log(`[meta] ✓ WhatsApp now delivers to ${callback} (set automatically, nothing to paste).`)
      } else {
        log.warn(`[meta] Meta accepted the new URL but still reports ${active}. Check WhatsApp → Configuration in the Meta app.`)
      }
      return 'updated'
    } catch (error) {
      if (error.code === 190) return reportBadToken(log, error)
      if (attempt === retries) {
        log.warn([
          `[meta] ✗ Could not give Meta the new URL (${error.message}).`,
          `        Paste it by hand: Meta app → WhatsApp → Configuration → Webhook → ${callback}`,
        ].join('\n'))
        return 'failed'
      }
      await sleep(attempt * retryMs)
    }
  }
  return 'failed'
}

function reportBadToken(log, error) {
  log.warn([
    `[meta] ✗ Meta rejected WHATSAPP_ACCESS_TOKEN: ${error.message}`,
    '        Create a never-expiring System User token (README → "Going live with WhatsApp"), put it in .env and restart.',
  ].join('\n'))
  return 'token-invalid'
}
