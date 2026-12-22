import { createHash, createHmac } from 'node:crypto'

/**
 * Zero-dependency S3-compatible object storage client (AWS Signature Version 4).
 *
 * Works with any S3-compatible provider that has a free tier — Cloudflare R2 (10 GB free,
 * no egress fees), Backblaze B2 or Supabase Storage — as well as MinIO for local testing.
 * Secrets are read from server environment variables only and are never sent to the browser.
 */

const SERVICE = 's3'
const DEFAULT_TIMEOUT_MS = 30_000
const REQUIRED_CLOUD_VARS = [
  'SENTRAVA_S3_ENDPOINT', 'SENTRAVA_S3_BUCKET', 'SENTRAVA_S3_ACCESS_KEY_ID', 'SENTRAVA_S3_SECRET_ACCESS_KEY',
]

export class ObjectStorageError extends Error {
  constructor(message, { status = 0, code = '', operation = '', key = '' } = {}) {
    super(message)
    this.name = 'ObjectStorageError'
    this.status = status
    this.code = code
    this.operation = operation
    this.key = key
  }
}

const rfc3986 = (value) => encodeURIComponent(String(value)).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
const sha256Hex = (data) => createHash('sha256').update(data).digest('hex')
const hmac = (key, data) => createHmac('sha256', key).update(data).digest()

/** Normalise and validate storage settings. Throws a clear error when cloud storage is half-configured. */
export function normalizeStorageConfig(env = process.env) {
  const rawDriver = String(env.SENTRAVA_STORAGE_DRIVER ?? '').trim().toLowerCase()
  if (rawDriver === '' || rawDriver === 'sqlite' || rawDriver === 'local' || rawDriver === 'none' || rawDriver === 'off') {
    return { driver: 'sqlite', cloud: false }
  }
  if (rawDriver !== 's3' && rawDriver !== 'r2') {
    throw new Error(`SENTRAVA_STORAGE_DRIVER must be "sqlite", "s3" or "r2" (got "${rawDriver}").`)
  }
  const read = (name) => String(env[name] ?? '').trim()
  const missing = REQUIRED_CLOUD_VARS.filter((name) => !read(name))
  if (missing.length) {
    throw new Error(`Cloud document storage is enabled (SENTRAVA_STORAGE_DRIVER=${rawDriver}) but these variables are missing: ${missing.join(', ')}. Set them in .env (or your host's environment) or switch SENTRAVA_STORAGE_DRIVER=sqlite.`)
  }
  const endpoint = read('SENTRAVA_S3_ENDPOINT').replace(/\/+$/, '')
  let parsedEndpoint
  try { parsedEndpoint = new URL(endpoint) } catch { parsedEndpoint = null }
  if (!parsedEndpoint || !['http:', 'https:'].includes(parsedEndpoint.protocol)) {
    throw new Error('SENTRAVA_S3_ENDPOINT must be a full http(s) URL, for example https://<account-id>.r2.cloudflarestorage.com.')
  }
  const prefix = read('SENTRAVA_S3_PREFIX').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/') || 'sentrava'
  if (!/^[A-Za-z0-9._\-/]+$/.test(prefix)) {
    throw new Error('SENTRAVA_S3_PREFIX may only contain letters, numbers, dots, dashes, underscores and slashes.')
  }
  const timeoutMs = Number(read('SENTRAVA_S3_TIMEOUT_MS'))
  return {
    driver: 's3',
    requestedDriver: rawDriver === 'r2' ? 'r2' : 's3',
    cloud: true,
    endpoint,
    region: read('SENTRAVA_S3_REGION') || 'auto',
    bucket: read('SENTRAVA_S3_BUCKET'),
    accessKeyId: read('SENTRAVA_S3_ACCESS_KEY_ID'),
    secretAccessKey: read('SENTRAVA_S3_SECRET_ACCESS_KEY'),
    prefix,
    forcePathStyle: read('SENTRAVA_S3_FORCE_PATH_STYLE') !== 'false',
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs >= 1000 ? timeoutMs : DEFAULT_TIMEOUT_MS,
  }
}

/** Build the URL (and its canonical query string) for an object key. Exported for tests. */
export function buildObjectUrl(config, key = '', query = []) {
  const url = new URL(config.endpoint)
  const basePath = url.pathname.replace(/\/+$/, '')
  const encodedKey = String(key ?? '').split('/').map(rfc3986).join('/')
  if (config.forcePathStyle) {
    url.pathname = `${basePath}/${rfc3986(config.bucket)}${encodedKey ? `/${encodedKey}` : ''}`
  } else {
    url.hostname = `${config.bucket}.${url.hostname}`
    url.pathname = `${basePath}${encodedKey ? `/${encodedKey}` : ''}`
  }
  const pairs = query
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([name, value]) => [rfc3986(name), rfc3986(value)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : (a[0] < b[0] ? -1 : 1)))
  const canonicalQuery = pairs.map(([name, value]) => `${name}=${value}`).join('&')
  url.search = canonicalQuery
  return { url, canonicalQuery }
}

function amzDateOf(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

/** Create SigV4 headers for one request. Returns only the headers to send (host is set by fetch). */
export function signS3Request(config, { method, url, canonicalQuery, payloadHash, headers = {}, now = new Date() }) {
  const amzDate = amzDateOf(now)
  const dateStamp = amzDate.slice(0, 8)
  const canonical = {}
  for (const [name, value] of Object.entries({ ...headers, host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate })) {
    if (value === undefined || value === null) continue
    canonical[name.toLowerCase()] = String(value).trim().replace(/\s+/g, ' ')
  }
  const names = Object.keys(canonical).sort()
  const canonicalHeaders = names.map((name) => `${name}:${canonical[name]}\n`).join('')
  const signedHeaders = names.join(';')
  const canonicalRequest = `${method}\n${url.pathname}\n${canonicalQuery}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`
  const scope = `${dateStamp}/${config.region}/${SERVICE}/aws4_request`
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, dateStamp), config.region), SERVICE), 'aws4_request')
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex')
  const outgoing = { ...headers }
  outgoing['x-amz-content-sha256'] = payloadHash
  outgoing['x-amz-date'] = amzDate
  outgoing.authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  return outgoing
}

function xmlUnescape(text) {
  return String(text ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

function errorCodeFromXml(text) {
  const code = /<Code>([^<]*)<\/Code>/.exec(text)?.[1]
  const message = /<Message>([^<]*)<\/Message>/.exec(text)?.[1]
  return { code: code ? xmlUnescape(code) : '', message: message ? xmlUnescape(message) : '' }
}

function parseListXml(xml) {
  const items = []
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1]
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(block)?.[1]
    if (key === undefined) continue
    const size = Number(/<Size>(\d+)<\/Size>/.exec(block)?.[1] ?? 0)
    const lastModified = /<LastModified>([^<]*)<\/LastModified>/.exec(block)?.[1] ?? ''
    items.push({ key: xmlUnescape(key), sizeBytes: Number.isFinite(size) ? size : 0, lastModified })
  }
  const truncated = /<IsTruncated>(true|false)<\/IsTruncated>/i.exec(xml)?.[1]?.toLowerCase() === 'true'
  const nextToken = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1]
  return { items, truncated, nextToken: nextToken ? xmlUnescape(nextToken) : '' }
}

/** Sanitise a human file name for use inside an object key (keeps the extension at the end). */
export function sanitizeObjectName(fileName) {
  const base = String(fileName ?? '').split(/[\\/]/).pop() ?? ''
  const cleaned = base.normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_').replace(/^[_.]+/, '')
  if (!cleaned) return 'file'
  if (cleaned.length <= 120) return cleaned
  const dot = cleaned.lastIndexOf('.')
  const extension = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : ''
  return `${cleaned.slice(0, 120 - extension.length)}${extension}`
}

/** Object key for an uploaded copy (legal vault copy or induction document). */
export function attachmentObjectKey(prefix, { projectId, entityType, attachmentId, fileName }) {
  const safeType = String(entityType ?? 'document').replace(/[^a-z0-9_]/gi, '_').toLowerCase()
  const safeProject = String(projectId ?? 'project').replace(/[^A-Za-z0-9._-]/g, '_')
  return `${prefix}/attachments/${safeProject}/${safeType}/${attachmentId}-${sanitizeObjectName(fileName)}`
}

function requireKey(key) {
  const value = String(key ?? '').replace(/^\/+/, '')
  if (!value) throw new ObjectStorageError('An object key is required.', { code: 'INVALID_KEY' })
  return value
}

/**
 * Create the document storage client.
 * With no S3 settings (the default) the client reports `cloud: false` and the API keeps
 * storing uploaded copies as SQLite BLOBs exactly as before.
 */
export function createObjectStorage(env = process.env) {
  const config = normalizeStorageConfig(env)
  if (!config.cloud) {
    const notConfigured = () => {
      throw new ObjectStorageError('Cloud document storage is not configured on this server.', { code: 'STORAGE_NOT_CONFIGURED' })
    }
    return {
      cloud: false, driver: 'sqlite', prefix: '',
      describe: () => ({ driver: 'sqlite', cloud: false, bucket: '', endpointHost: '', region: '', prefix: '', pathStyle: '' }),
      put: async () => notConfigured(),
      get: async () => notConfigured(),
      remove: async () => notConfigured(),
      list: async () => notConfigured(),
    }
  }

  async function request(method, { key = '', query = [], body = null, contentType = '' } = {}) {
    const safeKey = method === 'LIST' ? '' : requireKey(key)
    const { url, canonicalQuery } = buildObjectUrl(config, safeKey, query)
    const payload = body === null || body === undefined ? Buffer.alloc(0) : Buffer.from(body)
    const payloadHash = sha256Hex(payload)
    const baseHeaders = contentType ? { 'content-type': contentType } : {}
    const headers = signS3Request(config, { method: method === 'LIST' ? 'GET' : method, url, canonicalQuery, payloadHash, headers: baseHeaders })
    let response
    try {
      response = await fetch(url, {
        method: method === 'LIST' ? 'GET' : method,
        headers,
        body: payload.length > 0 && method !== 'GET' && method !== 'DELETE' ? payload : undefined,
        signal: AbortSignal.timeout(config.timeoutMs),
        redirect: 'error',
      })
    } catch (error) {
      const detail = error?.name === 'TimeoutError' ? 'the request timed out' : (error?.cause?.message ?? error?.message ?? 'network error')
      throw new ObjectStorageError(`Cloud storage request failed (${method}): ${detail}`, { code: error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', operation: method, key: safeKey })
    }
    if (method === 'GET') {
      const buffer = Buffer.from(await response.arrayBuffer())
      if (!response.ok) {
        const parsed = errorCodeFromXml(buffer.toString('utf8'))
        throw new ObjectStorageError(parsed.message || `Cloud storage returned HTTP ${response.status}.`, { status: response.status, code: parsed.code || `HTTP_${response.status}`, operation: method, key: safeKey })
      }
      return buffer
    }
    const text = await response.text().catch(() => '')
    if (!response.ok) {
      const parsed = errorCodeFromXml(text)
      throw new ObjectStorageError(parsed.message || `Cloud storage returned HTTP ${response.status}.`, { status: response.status, code: parsed.code || `HTTP_${response.status}`, operation: method, key: safeKey })
    }
    return method === 'LIST' ? text : Buffer.from(text)
  }

  return {
    cloud: true,
    driver: 's3',
    prefix: config.prefix,
    bucket: config.bucket,
    describe: () => ({
      driver: 's3', cloud: true, bucket: config.bucket, endpointHost: new URL(config.endpoint).host,
      region: config.region, prefix: config.prefix, pathStyle: config.forcePathStyle ? 'path' : 'virtual-host',
    }),
    /** Upload bytes (Buffer/Uint8Array) under `key`. Overwrites any existing object at that key. */
    async put(key, bytes, contentType = 'application/octet-stream') {
      const safeKey = requireKey(key)
      const payload = Buffer.from(bytes ?? Buffer.alloc(0))
      await request('PUT', { key: safeKey, body: payload, contentType })
      return { key: safeKey, sizeBytes: payload.length }
    },
    /** Download an object as a Buffer. Throws ObjectStorageError with status 404 when it does not exist. */
    async get(key) {
      return request('GET', { key: requireKey(key) })
    },
    /** Delete an object. Returns true when the provider accepted the delete (S3 deletes are idempotent), false when it reported 404. */
    async remove(key) {
      const safeKey = requireKey(key)
      const { url, canonicalQuery } = buildObjectUrl(config, safeKey)
      const payloadHash = sha256Hex(Buffer.alloc(0))
      const headers = signS3Request(config, { method: 'DELETE', url, canonicalQuery, payloadHash, headers: {} })
      let response
      try {
        response = await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(config.timeoutMs), redirect: 'error' })
      } catch (error) {
        const detail = error?.name === 'TimeoutError' ? 'the request timed out' : (error?.cause?.message ?? error?.message ?? 'network error')
        throw new ObjectStorageError(`Cloud storage request failed (DELETE): ${detail}`, { code: 'NETWORK', operation: 'DELETE', key: safeKey })
      }
      const text = await response.text().catch(() => '')
      if (response.status === 404) return false
      if (!response.ok) {
        const parsed = errorCodeFromXml(text)
        throw new ObjectStorageError(parsed.message || `Cloud storage returned HTTP ${response.status}.`, { status: response.status, code: parsed.code || `HTTP_${response.status}`, operation: 'DELETE', key: safeKey })
      }
      return true
    },
    /** List objects under a prefix (all pages, up to `limit`). */
    async list(prefix, { limit = 5000 } = {}) {
      const items = []
      let continuationToken = ''
      for (let page = 0; page < 50 && items.length < limit; page += 1) {
        const query = [['list-type', '2'], ['prefix', prefix], ['max-keys', '1000']]
        if (continuationToken) query.push(['continuation-token', continuationToken])
        const xml = await request('LIST', { query })
        const parsed = parseListXml(xml)
        items.push(...parsed.items)
        if (!parsed.truncated || !parsed.nextToken) break
        continuationToken = parsed.nextToken
      }
      return items.slice(0, limit)
    },
  }
}
