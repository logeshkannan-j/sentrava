import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { createServer as createNetServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { attachmentObjectKey, buildObjectUrl, createObjectStorage, normalizeStorageConfig, sanitizeObjectName, signS3Request } from './object-storage.mjs'
import { backupObjectKey, createDatabaseBackup, isBackupFileName, listCloudBackups, listLocalBackups, readBackupFile } from './backup.mjs'
import { createStore } from './store.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-cloud-test-'))
const children = []
const PROJECT = 'PR-2026-001'

// ---------- Helpers ----------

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

const CLOUD_VARS = ['SENTRAVA_STORAGE_DRIVER', 'SENTRAVA_S3_ENDPOINT', 'SENTRAVA_S3_REGION', 'SENTRAVA_S3_BUCKET', 'SENTRAVA_S3_ACCESS_KEY_ID', 'SENTRAVA_S3_SECRET_ACCESS_KEY', 'SENTRAVA_S3_PREFIX', 'SENTRAVA_S3_FORCE_PATH_STYLE', 'SENTRAVA_S3_TIMEOUT_MS']
const BLANK_CLOUD_ENV = Object.fromEntries(CLOUD_VARS.map((name) => [name, '']))

function cloudEnv(endpoint, extra = {}) {
  return {
    SENTRAVA_STORAGE_DRIVER: 's3', SENTRAVA_S3_ENDPOINT: endpoint, SENTRAVA_S3_REGION: 'auto',
    SENTRAVA_S3_BUCKET: 'sentrava-test', SENTRAVA_S3_ACCESS_KEY_ID: 'TESTACCESSKEY', SENTRAVA_S3_SECRET_ACCESS_KEY: 'test-secret-key',
    SENTRAVA_S3_PREFIX: 'sentrava', ...extra,
  }
}

function baseEnv() {
  const env = {
    ...process.env, ...BLANK_CLOUD_ENV, OLLAMA_MODEL: '', AGENT_PROVIDER: '', SENTRAVA_AI_BASE_URL: '', SENTRAVA_AI_MODEL: '', SENTRAVA_AI_API_KEY: '', SENTRAVA_AI_CHAT: '', WHATSAPP_AGENT: '', WHATSAPP_WEBHOOK_PORT: '',
    HOST: '', SENTRAVA_SERVE_APP: '', SENTRAVA_DEMO_SIGN_IN: '', SENTRAVA_WORKSPACE_FILE: 'none', SENTRAVA_CLOUD_SYNC: 'false', SENTRAVA_ADMIN_PASSWORD: '', DEEPSEEK_API_KEY: '', DEEPSEEK_MODEL: '', DEEPSEEK_BASE_URL: '',
  }
  delete env.SENTRAVA_DEV_ROLE
  delete env.SENTRAVA_DEV_PROJECTS
  delete env.SENTRAVA_DEV_ACTOR_ID
  return env
}

async function startServer(name, env = {}) {
  const port = await freePort()
  const child = spawn(process.execPath, [resolve(root, 'server/index.mjs')], {
    cwd: root,
    env: { ...baseEnv(), ...env, SENTRAVA_DB_PATH: join(tempDir, `${name}.sqlite`), WHATSAPP_TUNNEL_INFO: join(tempDir, `${name}-tunnel.json`), API_PORT: String(port) },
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
      if (response.ok) return { baseUrl, stop: () => child.kill(), output: () => output }
    } catch { /* not listening yet */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100))
  }
  throw new Error(`${name} server did not start in time: ${output}`)
}

async function api(baseUrl, path, { method = 'GET', projectId = PROJECT, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(projectId ? { 'x-project-id': projectId } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const buffer = Buffer.from(await response.arrayBuffer())
  let data
  try { data = JSON.parse(buffer.toString('utf8')) } catch { data = buffer }
  return { status: response.status, data, buffer, headers: response.headers }
}

/** Run a CLI script asynchronously so the in-process fake S3 server can answer its requests. */
function runScript(script, args, env) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [resolve(root, script), ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('close', (status) => resolveRun({ status, stdout, stderr }))
  })
}

const xmlEscape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
const sendXml = (response, status, xml) => { response.writeHead(status, { 'content-type': 'application/xml' }); response.end(xml) }

/** Minimal in-memory S3-compatible server (path-style) used to exercise the real storage client end to end. */
function startFakeS3() {
  const objects = new Map()
  const requests = []
  const state = { mode: 'ok', bucket: 'sentrava-test' }
  const server = createHttpServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const url = new URL(request.url, 'http://127.0.0.1')
    requests.push({ method: request.method, path: url.pathname, search: url.search, headers: request.headers, body })
    const auth = String(request.headers.authorization ?? '')
    if (state.mode === 'denied') return sendXml(response, 403, '<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>')
    if (state.mode === 'down') return sendXml(response, 503, '<Error><Code>ServiceUnavailable</Code><Message>Storage is temporarily unavailable</Message></Error>')
    if (!auth.startsWith('AWS4-HMAC-SHA256 Credential=') || !request.headers['x-amz-date'] || !request.headers['x-amz-content-sha256']) {
      return sendXml(response, 403, '<Error><Code>AccessDenied</Code><Message>Missing Signature Version 4 headers</Message></Error>')
    }
    // Every signed request must carry a payload hash that matches the body that arrived.
    const actualHash = createHash('sha256').update(body).digest('hex')
    if (request.headers['x-amz-content-sha256'] !== actualHash) {
      return sendXml(response, 400, '<Error><Code>XAmzContentSHA256Mismatch</Code><Message>The provided content SHA256 does not match</Message></Error>')
    }
    const bucketPrefix = `/${state.bucket}`
    if (url.pathname !== bucketPrefix && !url.pathname.startsWith(`${bucketPrefix}/`)) {
      return sendXml(response, 404, '<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>')
    }
    const key = decodeURIComponent(url.pathname.slice(bucketPrefix.length + 1))
    if (request.method === 'PUT' && key) {
      objects.set(key, { body, contentType: String(request.headers['content-type'] ?? '') })
      response.writeHead(200, { etag: `"${createHash('md5').update(body).digest('hex')}"` })
      response.end()
      return
    }
    if (request.method === 'GET' && key) {
      const item = objects.get(key)
      if (!item) return sendXml(response, 404, '<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>')
      response.writeHead(200, { 'content-type': item.contentType || 'application/octet-stream', 'content-length': String(item.body.length) })
      response.end(item.body)
      return
    }
    if (request.method === 'DELETE' && key) {
      objects.delete(key)
      response.writeHead(204)
      response.end()
      return
    }
    if (request.method === 'GET' && !key && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') ?? ''
      const items = [...objects.entries()].filter(([itemKey]) => itemKey.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b))
      const contents = items.map(([itemKey, item]) => `<Contents><Key>${xmlEscape(itemKey)}</Key><LastModified>2026-12-22T10:00:00.000Z</LastModified><Size>${item.body.length}</Size></Contents>`).join('')
      return sendXml(response, 200, `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${state.bucket}</Name><Prefix>${xmlEscape(prefix)}</Prefix><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`)
    }
    sendXml(response, 400, '<Error><Code>InvalidRequest</Code><Message>Unsupported fake S3 request</Message></Error>')
  })
  return new Promise((resolveStart) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolveStart({ server, port, endpoint: `http://127.0.0.1:${port}`, objects, requests, state })
    })
  })
}

let fakeS3
let cloudServer
let restrictedServer

before(async () => {
  fakeS3 = await startFakeS3()
  cloudServer = await startServer('cloud', { ...cloudEnv(fakeS3.endpoint), SENTRAVA_BACKUP_DIR: join(tempDir, 'backups-cloud') })
  restrictedServer = await startServer('restricted', {
    ...cloudEnv(fakeS3.endpoint), SENTRAVA_BACKUP_DIR: join(tempDir, 'backups-restricted'),
    SENTRAVA_DEV_ROLE: 'gate_operator', SENTRAVA_DEV_PROJECTS: PROJECT, SENTRAVA_DEV_ACTOR_ID: 'gate.cloud-test',
  })
})

after(async () => {
  for (const child of children) { try { child.kill() } catch { /* already exited */ } }
  await new Promise((resolveClose) => fakeS3.server.close(resolveClose))
  await new Promise((resolveWait) => setTimeout(resolveWait, 150))
  rmSync(tempDir, { recursive: true, force: true })
})

// ---------- Unit tests: configuration & signing ----------

test('storage configuration defaults to SQLite and rejects half-configured cloud settings', () => {
  assert.deepEqual(normalizeStorageConfig({}), { driver: 'sqlite', cloud: false })
  assert.deepEqual(normalizeStorageConfig({ SENTRAVA_STORAGE_DRIVER: 'sqlite' }), { driver: 'sqlite', cloud: false })
  assert.throws(() => normalizeStorageConfig({ SENTRAVA_STORAGE_DRIVER: 'ftp' }), /must be "sqlite", "s3" or "r2"/)
  assert.throws(
    () => normalizeStorageConfig({ SENTRAVA_STORAGE_DRIVER: 's3' }),
    /SENTRAVA_S3_ENDPOINT, SENTRAVA_S3_BUCKET, SENTRAVA_S3_ACCESS_KEY_ID, SENTRAVA_S3_SECRET_ACCESS_KEY/,
  )
  assert.throws(
    () => normalizeStorageConfig({ SENTRAVA_STORAGE_DRIVER: 'r2', SENTRAVA_S3_ENDPOINT: 'not-a-url', SENTRAVA_S3_BUCKET: 'b', SENTRAVA_S3_ACCESS_KEY_ID: 'a', SENTRAVA_S3_SECRET_ACCESS_KEY: 's' }),
    /full http\(s\) URL/,
  )
  const config = normalizeStorageConfig({
    SENTRAVA_STORAGE_DRIVER: 'r2', SENTRAVA_S3_ENDPOINT: 'https://acc.r2.cloudflarestorage.com/', SENTRAVA_S3_BUCKET: 'docs',
    SENTRAVA_S3_ACCESS_KEY_ID: 'key', SENTRAVA_S3_SECRET_ACCESS_KEY: 'secret', SENTRAVA_S3_PREFIX: '/sentrava/prod/',
  })
  assert.equal(config.driver, 's3')
  assert.equal(config.requestedDriver, 'r2')
  assert.equal(config.region, 'auto')
  assert.equal(config.endpoint, 'https://acc.r2.cloudflarestorage.com')
  assert.equal(config.prefix, 'sentrava/prod')
  assert.equal(config.forcePathStyle, true)
  assert.equal(config.timeoutMs, 30000)
  const sqlite = createObjectStorage({})
  assert.equal(sqlite.cloud, false)
  assert.equal(sqlite.describe().driver, 'sqlite')
})

test('object keys, URLs and file names are sanitised safely', () => {
  assert.equal(sanitizeObjectName('../../evil name (1).pdf'), 'evil_name_1_.pdf')
  assert.equal(sanitizeObjectName('***'), 'file')
  assert.ok(sanitizeObjectName(`${'a'.repeat(300)}.pdf`).length <= 120)
  assert.ok(sanitizeObjectName(`${'a'.repeat(300)}.pdf`).endsWith('.pdf'))
  const key = attachmentObjectKey('sentrava', { projectId: 'PR-2026-001', entityType: 'legal_document', attachmentId: 'abc', fileName: 'Licence copy.pdf' })
  assert.equal(key, 'sentrava/attachments/PR-2026-001/legal_document/abc-Licence_copy.pdf')
  const pathStyle = buildObjectUrl({ endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'docs', forcePathStyle: true }, 'a b/c.pdf', [['prefix', 'sentrava/attachments/'], ['list-type', '2']])
  assert.equal(pathStyle.url.pathname, '/docs/a%20b/c.pdf')
  assert.equal(pathStyle.canonicalQuery, 'list-type=2&prefix=sentrava%2Fattachments%2F')
  const virtualHost = buildObjectUrl({ endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'docs', forcePathStyle: false }, 'a b/c.pdf')
  assert.equal(virtualHost.url.hostname, 'docs.acc.r2.cloudflarestorage.com')
  assert.equal(virtualHost.url.pathname, '/a%20b/c.pdf')
})

test('SigV4 signing matches an independently computed canonical request', () => {
  const config = { region: 'us-east-1', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }
  const { url, canonicalQuery } = buildObjectUrl({ endpoint: 'https://s3.us-east-1.amazonaws.com', bucket: 'examplebucket', forcePathStyle: true }, 'test.txt')
  const payloadHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  const headers = signS3Request(config, { method: 'GET', url, canonicalQuery, payloadHash, now: new Date('2013-05-24T00:00:00Z') })
  // Hand-built canonical request for GET /examplebucket/test.txt with host, x-amz-content-sha256 and x-amz-date.
  const canonicalRequest = [
    'GET', '/examplebucket/test.txt', '',
    'host:s3.us-east-1.amazonaws.com', `x-amz-content-sha256:${payloadHash}`, 'x-amz-date:20130524T000000Z', '',
    'host;x-amz-content-sha256;x-amz-date', payloadHash,
  ].join('\n')
  const scope = '20130524/us-east-1/s3/aws4_request'
  const stringToSign = ['AWS4-HMAC-SHA256', '20130524T000000Z', scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')
  const hmac = (key, data) => createHmac('sha256', key).update(data).digest()
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, '20130524'), 'us-east-1'), 's3'), 'aws4_request')
  const expectedSignature = createHmac('sha256', signingKey).update(stringToSign).digest('hex')
  assert.equal(headers['x-amz-date'], '20130524T000000Z')
  assert.equal(headers['x-amz-content-sha256'], payloadHash)
  assert.equal(headers.authorization, `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${expectedSignature}`)
  // `host` is intentionally left to fetch, which sets it from the URL; it is still part of the signed headers.
  assert.equal('host' in headers, false)
  // Content-type participates in the signature when provided.
  const withType = signS3Request(config, { method: 'PUT', url, canonicalQuery, payloadHash, headers: { 'content-type': 'application/pdf' }, now: new Date('2013-05-24T00:00:00Z') })
  assert.match(withType.authorization, /SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date/)
})

// ---------- Unit tests: storage client against the fake S3 server ----------

test('object storage client puts, gets, lists and removes objects with signed requests', async () => {
  const storage = createObjectStorage(cloudEnv(fakeS3.endpoint))
  assert.equal(storage.cloud, true)
  assert.equal(storage.describe().bucket, 'sentrava-test')
  assert.equal(storage.describe().pathStyle, 'path')
  fakeS3.state.mode = 'ok'
  const bytes = Buffer.from('%PDF-1.4 unit test payload')
  const put = await storage.put('sentrava/unit/hello.pdf', bytes, 'application/pdf')
  assert.deepEqual(put, { key: 'sentrava/unit/hello.pdf', sizeBytes: bytes.length })
  const lastPut = fakeS3.requests.at(-1)
  assert.equal(lastPut.method, 'PUT')
  assert.equal(lastPut.headers['content-type'], 'application/pdf')
  assert.match(String(lastPut.headers.authorization), /^AWS4-HMAC-SHA256 Credential=TESTACCESSKEY\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/)
  assert.deepEqual(await storage.get('sentrava/unit/hello.pdf'), bytes)
  await storage.put('sentrava/unit/second.txt', Buffer.from('two'), 'text/plain')
  const listed = await storage.list('sentrava/unit/')
  assert.deepEqual(listed.map((item) => item.key), ['sentrava/unit/hello.pdf', 'sentrava/unit/second.txt'])
  assert.equal(listed[0].sizeBytes, bytes.length)
  assert.equal(await storage.remove('sentrava/unit/hello.pdf'), true)
  assert.equal(fakeS3.objects.has('sentrava/unit/hello.pdf'), false)
  // S3-compatible providers accept repeated deletes of the same key (idempotent), so removing again succeeds harmlessly.
  assert.equal(await storage.remove('sentrava/unit/hello.pdf'), true)
  await assert.rejects(storage.get('sentrava/unit/hello.pdf'), (error) => error.code === 'NoSuchKey' && error.status === 404)
  fakeS3.state.mode = 'denied'
  await assert.rejects(storage.put('sentrava/unit/denied.txt', Buffer.from('x')), (error) => error.code === 'AccessDenied' && error.status === 403)
  fakeS3.state.mode = 'down'
  await assert.rejects(storage.get('sentrava/unit/second.txt'), (error) => error.status === 503)
  fakeS3.state.mode = 'ok'
  const closedPort = await freePort()
  const offline = createObjectStorage(cloudEnv(`http://127.0.0.1:${closedPort}`, { SENTRAVA_S3_TIMEOUT_MS: '1500' }))
  await assert.rejects(offline.get('sentrava/unit/second.txt'), (error) => error.code === 'NETWORK')
  await storage.remove('sentrava/unit/second.txt')
})

// ---------- Unit tests: backup module ----------

test('database backup creates a consistent SQLite snapshot, uploads it, prunes old copies and falls back to local', async () => {
  const dbPath = join(tempDir, 'backup-unit.sqlite')
  const backupDir = join(tempDir, 'backup-unit-dir')
  const store = createStore(dbPath, { seed: true })
  const attachmentBytes = Buffer.from('local blob in backup fixture')
  store.insertAttachment({ projectId: PROJECT, entityType: 'legal_document', entityId: 'doc-1', fileName: 'fixture.txt', mimeType: 'text/plain', sizeBytes: attachmentBytes.length, data: attachmentBytes }, { actorId: 'tester', name: 'Tester' })
  const expectedRecords = store.getStats().records
  const storage = createObjectStorage(cloudEnv(fakeS3.endpoint))
  fakeS3.state.mode = 'ok'

  const first = await createDatabaseBackup({ store, storage, backupDir, keep: 2, now: new Date('2026-12-22T10:00:00Z') })
  assert.equal(first.fileName, 'sentrava-backup-20261222T100000Z.sqlite')
  assert.equal(first.uploaded, true)
  assert.equal(first.key, 'sentrava/backups/sentrava-backup-20261222T100000Z.sqlite')
  assert.equal(isBackupFileName(first.fileName), true)
  assert.equal(backupObjectKey('sentrava', first.fileName), first.key)
  assert.ok(fakeS3.objects.get(first.key).body.subarray(0, 16).toString('utf8') === 'SQLite format 3\0')
  const snapshot = new DatabaseSync(first.filePath, { readOnly: true })
  try {
    assert.equal(Object.values(snapshot.prepare('PRAGMA integrity_check').get())[0], 'ok')
    assert.equal(snapshot.prepare('SELECT COUNT(*) AS count FROM records').get().count, expectedRecords)
    assert.equal(snapshot.prepare('SELECT COUNT(*) AS count FROM attachments').get().count, 1)
  } finally {
    snapshot.close()
  }

  // Same timestamp twice in one second gets a unique suffix; keep=2 prunes the oldest snapshot locally and in the cloud.
  const second = await createDatabaseBackup({ store, storage, backupDir, keep: 2, now: new Date('2026-12-22T10:00:00Z') })
  assert.equal(second.fileName, 'sentrava-backup-20261222T100000Z-2.sqlite')
  const third = await createDatabaseBackup({ store, storage, backupDir, keep: 2, now: new Date('2026-12-22T10:05:00Z') })
  assert.equal(third.fileName, 'sentrava-backup-20261222T100500Z.sqlite')
  assert.deepEqual(third.prunedLocal, [first.fileName])
  assert.deepEqual(third.prunedCloud, [first.fileName])
  assert.equal(existsSync(first.filePath), false)
  assert.equal(fakeS3.objects.has(first.key), false)
  const localList = listLocalBackups(backupDir)
  assert.deepEqual(localList.map((item) => item.fileName), [third.fileName, second.fileName])
  const cloudList = await listCloudBackups(storage)
  assert.deepEqual(cloudList.map((item) => item.fileName), [third.fileName, second.fileName])

  const fromCloud = await readBackupFile({ storage, backupDir, fileName: third.fileName })
  assert.equal(fromCloud.source, 'cloud')
  assert.ok(fromCloud.bytes.subarray(0, 16).toString('utf8') === 'SQLite format 3\0')
  // If the cloud copy disappears the local snapshot is served instead.
  fakeS3.objects.delete(third.key)
  const fallback = await readBackupFile({ storage, backupDir, fileName: third.fileName })
  assert.equal(fallback.source, 'local')
  assert.equal(await readBackupFile({ storage, backupDir, fileName: '../etc/passwd' }), null)
  assert.equal(await readBackupFile({ storage, backupDir, fileName: 'sentrava-backup-20990101T000000Z.sqlite' }), null)

  // A failing upload keeps the local snapshot and reports the error.
  fakeS3.state.mode = 'down'
  const failed = await createDatabaseBackup({ store, storage, backupDir, keep: 5, now: new Date('2026-12-22T11:00:00Z') })
  fakeS3.state.mode = 'ok'
  assert.equal(failed.uploaded, false)
  assert.match(failed.uploadError, /temporarily unavailable/)
  assert.equal(existsSync(failed.filePath), true)
  store.close()
})

// ---------- CLI scripts: migrate + backup ----------

test('migrate script moves SQLite attachment blobs to cloud storage and is idempotent', async () => {
  const dbPath = join(tempDir, 'migrate-cli.sqlite')
  const store = createStore(dbPath, { seed: true })
  const bytes = Buffer.from('%PDF-1.4 migration fixture')
  const attachmentId = store.insertAttachment({ projectId: PROJECT, entityType: 'legal_document', entityId: 'doc-migrate', fileName: 'Migrate Me.pdf', mimeType: 'application/pdf', sizeBytes: bytes.length, data: bytes }, { actorId: 'tester', name: 'Tester' })
  store.close()
  const env = { ...baseEnv(), ...cloudEnv(fakeS3.endpoint) }
  fakeS3.state.mode = 'ok'

  const dry = await runScript('scripts/migrate-attachments-to-cloud.mjs', ['--db', dbPath, '--dry-run'], env)
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /Dry run: 1 attachment\(s\)/)
  const expectedKey = `sentrava/attachments/${PROJECT}/legal_document/${attachmentId}-Migrate_Me.pdf`
  assert.equal(fakeS3.objects.has(expectedKey), false)

  const run = await runScript('scripts/migrate-attachments-to-cloud.mjs', ['--db', dbPath], env)
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /Moved 1 of 1 attachment\(s\)/)
  assert.deepEqual(fakeS3.objects.get(expectedKey).body, bytes)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const row = db.prepare('SELECT storage_driver, storage_key, length(content) AS content_length, size_bytes FROM attachments WHERE id = ?').get(attachmentId)
    assert.equal(row.storage_driver, 's3')
    assert.equal(row.storage_key, expectedKey)
    assert.equal(row.content_length, 0)
    assert.equal(row.size_bytes, bytes.length)
  } finally {
    db.close()
  }
  const again = await runScript('scripts/migrate-attachments-to-cloud.mjs', ['--db', dbPath], env)
  assert.equal(again.status, 0, again.stderr)
  assert.match(again.stdout, /Nothing to move/)
})

test('backup CLI script uploads snapshots when cloud storage is configured and stays local otherwise', async () => {
  const dbPath = join(tempDir, 'backup-cli.sqlite')
  const store = createStore(dbPath, { seed: true })
  store.close()
  const backupDir = join(tempDir, 'backup-cli-dir')
  const env = { ...baseEnv(), ...cloudEnv(fakeS3.endpoint), SENTRAVA_BACKUP_DIR: backupDir }
  fakeS3.state.mode = 'ok'
  const uploaded = await runScript('scripts/backup-db.mjs', ['--db', dbPath, '--keep', '3'], env)
  assert.equal(uploaded.status, 0, uploaded.stderr)
  assert.match(uploaded.stdout, /Uploaded to cloud: sentrava-test\/sentrava\/backups\/sentrava-backup-\d{8}T\d{6}Z\.sqlite/)
  const local = await runScript('scripts/backup-db.mjs', ['--db', dbPath, '--local-only'], env)
  assert.equal(local.status, 0, local.stderr)
  assert.match(local.stdout, /Cloud upload skipped \(--local-only\)/)
  assert.ok(listLocalBackups(backupDir).length >= 2)
})

test('restore script validates snapshots, requires --yes, keeps a pre-restore copy and can restore from the cloud', async () => {
  const sourceDbPath = join(tempDir, 'restore-source.sqlite')
  const targetDbPath = join(tempDir, 'restore-target.sqlite')
  const cloudTargetDbPath = join(tempDir, 'restore-cloud-target.sqlite')
  const restoreBackupDir = join(tempDir, 'restore-backups')
  const store = createStore(sourceDbPath, { seed: true })
  const expectedRecords = store.getStats().records
  const expectedUsers = store.listUsers().length
  const snapshot = await createDatabaseBackup({ store, storage: null, backupDir: restoreBackupDir, now: new Date('2026-12-22T12:00:00Z') })
  store.close()
  assert.equal(snapshot.uploaded, false)

  // A different (empty) database that the restore will replace.
  const targetStore = createStore(targetDbPath, { seed: false })
  assert.equal(targetStore.listUsers().length, 0)
  targetStore.close()
  const targetBefore = readFileSync(targetDbPath)
  const env = { ...baseEnv(), ...cloudEnv(fakeS3.endpoint), SENTRAVA_BACKUP_DIR: restoreBackupDir }
  fakeS3.state.mode = 'ok'

  // Validation only: nothing is touched without --yes.
  const validateOnly = await runScript('scripts/restore-db.mjs', [snapshot.filePath, '--db', targetDbPath], env)
  assert.equal(validateOnly.status, 0, validateOnly.stderr)
  assert.match(validateOnly.stdout, new RegExp(`Backup validated: .*${snapshot.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  assert.match(validateOnly.stdout, /Validation only\. Stop the API server, then re-run with --yes/)
  assert.match(validateOnly.stdout, new RegExp(`${expectedUsers} users · ${expectedRecords} records`))
  assert.deepEqual(readFileSync(targetDbPath), targetBefore, 'validation must not modify the target database')

  // Rejects non-database files and missing files.
  const junkPath = join(tempDir, 'not-a-database.sqlite')
  writeFileSync(junkPath, 'this is not a SQLite database')
  const junk = await runScript('scripts/restore-db.mjs', [junkPath, '--db', targetDbPath, '--yes'], env)
  assert.notEqual(junk.status, 0)
  assert.match(`${junk.stdout}${junk.stderr}`, /Restore failed:/)
  assert.deepEqual(readFileSync(targetDbPath), targetBefore)
  const missing = await runScript('scripts/restore-db.mjs', [join(tempDir, 'nope.sqlite'), '--yes'], env)
  assert.notEqual(missing.status, 0)
  assert.match(`${missing.stdout}${missing.stderr}`, /backup file not found/)

  // Confirmed restore replaces the target and keeps a pre-restore safety copy.
  const restored = await runScript('scripts/restore-db.mjs', [snapshot.filePath, '--db', targetDbPath, '--yes'], env)
  assert.equal(restored.status, 0, restored.stderr)
  assert.match(restored.stdout, /Current database saved to .*pre-restore-/)
  assert.match(restored.stdout, /Restored database to /)
  const checkDb = new DatabaseSync(targetDbPath, { readOnly: true })
  try {
    assert.equal(Object.values(checkDb.prepare('PRAGMA integrity_check').get())[0], 'ok')
    assert.equal(checkDb.prepare('SELECT COUNT(*) AS count FROM users').get().count, expectedUsers)
    assert.equal(checkDb.prepare('SELECT COUNT(*) AS count FROM records').get().count, expectedRecords)
  } finally {
    checkDb.close()
  }
  assert.ok(readdirSync(restoreBackupDir).some((name) => /^pre-restore-\d{8}T\d{6}Z\.sqlite$/.test(name)), 'pre-restore copy should be kept in the backup folder')

  // Restore straight from the bucket (with cloud storage configured).
  const storage = createObjectStorage(cloudEnv(fakeS3.endpoint))
  const cloudStore = createStore(join(tempDir, 'restore-cloud-source.sqlite'), { seed: true })
  const cloudSnapshot = await createDatabaseBackup({ store: cloudStore, storage, backupDir: restoreBackupDir, now: new Date('2026-12-22T12:05:00Z') })
  cloudStore.close()
  assert.equal(cloudSnapshot.uploaded, true)
  const cloudEnvForRun = { ...baseEnv(), ...cloudEnv(fakeS3.endpoint), SENTRAVA_BACKUP_DIR: join(tempDir, 'restore-cloud-backups') }
  const fromCloud = await runScript('scripts/restore-db.mjs', ['--from-cloud', cloudSnapshot.fileName, '--db', cloudTargetDbPath, '--yes'], cloudEnvForRun)
  assert.equal(fromCloud.status, 0, fromCloud.stderr)
  assert.match(fromCloud.stdout, /Restored database to /)
  assert.equal(existsSync(cloudTargetDbPath), true)
  assert.equal(readdirSync(join(tempDir, 'restore-cloud-backups')).some((name) => name.startsWith('.restore-download-')), false, 'temporary cloud download should be cleaned up')
  const badCloudName = await runScript('scripts/restore-db.mjs', ['--from-cloud', '../evil.sqlite', '--yes'], cloudEnvForRun)
  assert.notEqual(badCloudName.status, 0)
  assert.match(`${badCloudName.stdout}${badCloudName.stderr}`, /--from-cloud expects a backup file name/)
})

// ---------- HTTP integration: API with cloud storage enabled ----------

test('API stores legal copies and induction files in cloud storage, downloads them, cleans up and reports honest failures', async () => {
  fakeS3.state.mode = 'ok'
  fakeS3.objects.clear()
  const baseUrl = cloudServer.baseUrl

  const system = await api(baseUrl, '/api/system')
  assert.equal(system.status, 200)
  assert.equal(system.data.storage.driver, 's3')
  assert.equal(system.data.storage.cloud, true)
  assert.equal(system.data.storage.bucket, 'sentrava-test')
  assert.equal(system.data.storage.prefix, 'sentrava')
  assert.equal(system.data.storage.attachments.cloud.count, 0)
  assert.equal(system.data.storage.attachments.local.count, 0)
  const storageCheck = system.data.checks.find((check) => check.name === 'Document storage')
  assert.match(storageCheck.detail, /Cloud object storage · bucket "sentrava-test"/)

  // Two legal documents to exercise upload, copy-to-another, copy-on-same and delete cleanup.
  const docOne = await api(baseUrl, '/api/legal-documents', { method: 'POST', body: { title: 'Cloud storage licence', documentNumber: 'LIC-CLD-01', category: 'Statutory Licence', party: 'Metro Authority', issueDate: '2026-01-10', expiryDate: '2027-01-09', confidentiality: 'Internal' } })
  assert.equal(docOne.status, 201, JSON.stringify(docOne.data))
  const docTwo = await api(baseUrl, '/api/legal-documents', { method: 'POST', body: { title: 'Cloud storage policy', documentNumber: 'POL-CLD-02', category: 'Management System' } })
  assert.equal(docTwo.status, 201, JSON.stringify(docTwo.data))
  const docOneId = docOne.data.document.id
  const docTwoId = docTwo.data.document.id

  const pdfBytes = Buffer.from('%PDF-1.4\n% SANTRA cloud integration test\n%%EOF\n')
  const uploadOne = await api(baseUrl, `/api/legal-documents/${docOneId}/attachments`, { method: 'POST', body: { fileName: 'Licence scan.pdf', dataBase64: pdfBytes.toString('base64'), label: 'Signed scan' } })
  assert.equal(uploadOne.status, 201, JSON.stringify(uploadOne.data))
  const attachmentOne = uploadOne.data.document.attachments[0]
  assert.equal(attachmentOne.fileName, 'Licence scan.pdf')
  assert.equal(attachmentOne.label, 'Signed scan')
  assert.equal('storageKey' in attachmentOne, false, 'internal cloud object key must not be exposed to the browser')
  assert.equal('storageDriver' in attachmentOne, false)
  const keyOne = `sentrava/attachments/${PROJECT}/legal_document/${attachmentOne.id}-Licence_scan.pdf`
  assert.ok(fakeS3.objects.has(keyOne), 'uploaded file should be stored in the cloud bucket')
  assert.deepEqual(fakeS3.objects.get(keyOne).body, pdfBytes)
  assert.equal(fakeS3.objects.get(keyOne).contentType, 'application/pdf')

  // SQLite keeps only an empty placeholder BLOB plus the storage pointer.
  const cloudDb = new DatabaseSync(join(tempDir, 'cloud.sqlite'), { readOnly: true })
  try {
    const row = cloudDb.prepare('SELECT storage_driver, storage_key, length(content) AS content_length, size_bytes FROM attachments WHERE id = ?').get(attachmentOne.id)
    assert.equal(row.storage_driver, 's3')
    assert.equal(row.storage_key, keyOne)
    assert.equal(row.content_length, 0)
    assert.equal(row.size_bytes, pdfBytes.length)
  } finally {
    cloudDb.close()
  }

  // Download and inline preview are fetched from the cloud on demand.
  const download = await api(baseUrl, `/api/attachments/${attachmentOne.id}/download?disposition=inline`)
  assert.equal(download.status, 200)
  assert.deepEqual(download.buffer, pdfBytes)
  assert.equal(download.headers.get('content-type'), 'application/pdf')
  assert.match(download.headers.get('content-disposition'), /^inline;/)
  assert.equal(download.headers.get('content-length'), String(pdfBytes.length))
  const downloadAttachment = await api(baseUrl, `/api/attachments/${attachmentOne.id}/download`)
  assert.match(downloadAttachment.headers.get('content-disposition'), /^attachment;/)

  // Copy from another document: the copy gets its own cloud object.
  const copyToTwo = await api(baseUrl, `/api/legal-documents/${docTwoId}/attachments/copy`, { method: 'POST', body: { attachmentId: attachmentOne.id, label: 'Copy for policy file' } })
  assert.equal(copyToTwo.status, 201, JSON.stringify(copyToTwo.data))
  const copyAttachment = copyToTwo.data.document.attachments[0]
  assert.equal(copyAttachment.fileName, 'Licence scan.pdf')
  assert.equal(copyAttachment.label, 'Copy for policy file')
  const keyCopy = `sentrava/attachments/${PROJECT}/legal_document/${copyAttachment.id}-Licence_scan.pdf`
  assert.notEqual(keyCopy, keyOne)
  assert.deepEqual(fakeS3.objects.get(keyCopy).body, pdfBytes)
  assert.deepEqual((await api(baseUrl, `/api/attachments/${copyAttachment.id}/download`)).buffer, pdfBytes)

  // Deleting the copy removes only the copy's object; the source stays downloadable.
  const deleteCopy = await api(baseUrl, `/api/legal-documents/${docTwoId}/attachments/${copyAttachment.id}`, { method: 'DELETE' })
  assert.equal(deleteCopy.status, 200, JSON.stringify(deleteCopy.data))
  assert.equal(fakeS3.objects.has(keyCopy), false)
  assert.equal(fakeS3.objects.has(keyOne), true)
  assert.equal((await api(baseUrl, `/api/attachments/${attachmentOne.id}/download`)).status, 200)

  // A second copy made onto the same document: deleting the document removes every object it owns.
  const selfCopy = await api(baseUrl, `/api/legal-documents/${docOneId}/attachments/copy`, { method: 'POST', body: { attachmentId: attachmentOne.id } })
  assert.equal(selfCopy.status, 201, JSON.stringify(selfCopy.data))
  const selfCopyAttachment = selfCopy.data.document.attachments.find((item) => item.id !== attachmentOne.id)
  assert.ok(selfCopyAttachment)
  const keySelfCopy = `sentrava/attachments/${PROJECT}/legal_document/${selfCopyAttachment.id}-Licence_scan.pdf`
  assert.ok(fakeS3.objects.has(keySelfCopy))
  const deleteDoc = await api(baseUrl, `/api/legal-documents/${docOneId}`, { method: 'DELETE' })
  assert.equal(deleteDoc.status, 200)
  assert.equal(fakeS3.objects.has(keyOne), false)
  assert.equal(fakeS3.objects.has(keySelfCopy), false)
  assert.equal(fakeS3.objects.size, 0)

  // Induction document upload -> cloud object -> download -> delete cleanup.
  const inductionList = await api(baseUrl, '/api/induction-documents')
  const worker = inductionList.data.workers[0]
  const inductionBytes = Buffer.from('ID proof scan bytes for cloud test')
  const inductionUpload = await api(baseUrl, '/api/induction-documents', { method: 'POST', body: { workerId: worker.id, documentType: 'ID Proof', title: 'Cloud ID proof', fileName: 'id-proof.pdf', dataBase64: inductionBytes.toString('base64') } })
  assert.equal(inductionUpload.status, 201, JSON.stringify(inductionUpload.data))
  const inductionDoc = inductionUpload.data.document
  const inductionAttachment = inductionDoc.attachments[0]
  const inductionKey = `sentrava/attachments/${PROJECT}/induction_document/${inductionAttachment.id}-id-proof.pdf`
  assert.ok(fakeS3.objects.has(inductionKey))
  assert.deepEqual(fakeS3.objects.get(inductionKey).body, inductionBytes)
  const inductionDownload = await api(baseUrl, `/api/attachments/${inductionAttachment.id}/download`)
  assert.equal(inductionDownload.status, 200)
  assert.deepEqual(inductionDownload.buffer, inductionBytes)
  const inductionDelete = await api(baseUrl, `/api/induction-documents/${inductionDoc.id}`, { method: 'DELETE' })
  assert.equal(inductionDelete.status, 200)
  assert.equal(fakeS3.objects.has(inductionKey), false)

  // Downloads library upload -> cloud object -> download -> delete cleanup.
  const libraryBytes = Buffer.from('%PDF-1.4\n% SANTRA downloads library cloud test\n%%EOF\n')
  const libraryUpload = await api(baseUrl, '/api/download-documents', { method: 'POST', body: { sectionId: 'audits', title: 'Rapid audit template', fileName: 'audit-template.pdf', dataBase64: libraryBytes.toString('base64') } })
  assert.equal(libraryUpload.status, 201, JSON.stringify(libraryUpload.data))
  const libraryDoc = libraryUpload.data.document
  assert.equal(libraryDoc.sectionId, 'audits')
  assert.equal('attachmentId' in libraryDoc, false)
  assert.equal('storageKey' in libraryDoc, false)
  assert.equal(fakeS3.objects.size, 1)
  const [libraryKey, libraryObject] = [...fakeS3.objects.entries()][0]
  assert.match(libraryKey, new RegExp(`^sentrava/attachments/${PROJECT}/download_document/.+-audit-template\\.pdf$`))
  assert.deepEqual(libraryObject.body, libraryBytes)
  assert.equal(libraryObject.contentType, 'application/pdf')
  const libraryDownload = await api(baseUrl, `/api/download-documents/${libraryDoc.id}/download?disposition=inline`)
  assert.equal(libraryDownload.status, 200)
  assert.deepEqual(libraryDownload.buffer, libraryBytes)
  assert.equal(libraryDownload.headers.get('content-type'), 'application/pdf')
  assert.match(libraryDownload.headers.get('content-disposition'), /^inline;/)
  const libraryDelete = await api(baseUrl, `/api/download-documents/${libraryDoc.id}`, { method: 'DELETE' })
  assert.equal(libraryDelete.status, 200, JSON.stringify(libraryDelete.data))
  assert.equal(fakeS3.objects.size, 0)
  assert.equal((await api(baseUrl, `/api/download-documents/${libraryDoc.id}/download`)).status, 404)

  // Honest failures: rejected credentials, unavailable storage, and a missing cloud object.
  const docTwoBefore = await api(baseUrl, `/api/legal-documents?q=${encodeURIComponent('Cloud storage policy')}`)
  assert.equal(docTwoBefore.data.documents[0].attachments.length, 0)

  fakeS3.state.mode = 'denied'
  const denied = await api(baseUrl, `/api/legal-documents/${docTwoId}/attachments`, { method: 'POST', body: { fileName: 'denied.pdf', dataBase64: pdfBytes.toString('base64') } })
  assert.equal(denied.status, 502)
  assert.match(denied.data.error, /rejected the server's credentials/)
  fakeS3.state.mode = 'down'
  const unavailable = await api(baseUrl, `/api/legal-documents/${docTwoId}/attachments`, { method: 'POST', body: { fileName: 'down.pdf', dataBase64: pdfBytes.toString('base64') } })
  assert.equal(unavailable.status, 502)
  assert.match(unavailable.data.error, /unavailable right now/)
  const libraryUnavailable = await api(baseUrl, '/api/download-documents', { method: 'POST', body: { sectionId: 'coshh', fileName: 'down.pdf', dataBase64: pdfBytes.toString('base64') } })
  assert.equal(libraryUnavailable.status, 502)
  assert.match(libraryUnavailable.data.error, /unavailable right now/)
  fakeS3.state.mode = 'ok'
  const docTwoAfter = await api(baseUrl, `/api/legal-documents?q=${encodeURIComponent('Cloud storage policy')}`)
  assert.equal(docTwoAfter.data.documents[0].attachments.length, 0, 'failed uploads must not leave attachment rows behind')
  const libraryAfterFailure = await api(baseUrl, '/api/download-documents?sectionId=coshh')
  assert.equal(libraryAfterFailure.data.documents.length, 0, 'failed downloads uploads must not leave document rows behind')
  assert.equal(fakeS3.objects.size, 0, 'failed uploads must not leave orphan objects behind')

  // Row exists but the cloud object disappeared -> honest 502, not a crash or empty file.
  const tempUpload = await api(baseUrl, `/api/legal-documents/${docTwoId}/attachments`, { method: 'POST', body: { fileName: 'vanish.pdf', dataBase64: pdfBytes.toString('base64') } })
  assert.equal(tempUpload.status, 201)
  const vanishId = tempUpload.data.document.attachments[0].id
  const vanishKey = `sentrava/attachments/${PROJECT}/legal_document/${vanishId}-vanish.pdf`
  assert.ok(fakeS3.objects.has(vanishKey))
  fakeS3.objects.delete(vanishKey)
  const missing = await api(baseUrl, `/api/attachments/${vanishId}/download`)
  assert.equal(missing.status, 502)
  assert.match(missing.data.error, /could not be found in cloud storage/)
  // Removing the broken row still succeeds (cloud delete reports "already missing").
  const cleanup = await api(baseUrl, `/api/legal-documents/${docTwoId}/attachments/${vanishId}`, { method: 'DELETE' })
  assert.equal(cleanup.status, 200)

  // Storage usage is reported per driver.
  const systemAfter = await api(baseUrl, '/api/system')
  assert.equal(systemAfter.data.storage.attachments.cloud.count, 0)
  assert.equal(systemAfter.data.storage.attachments.local.count, 0)
})

test('cloud database backup API creates, lists, downloads and guards snapshots', async () => {
  fakeS3.state.mode = 'ok'
  fakeS3.objects.clear()
  const baseUrl = cloudServer.baseUrl

  const created = await api(baseUrl, '/api/system/backup', { method: 'POST' })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const backup = created.data.backup
  assert.equal(backup.uploaded, true)
  assert.equal(backup.location, 'cloud')
  assert.equal(backup.createdAt !== undefined, true)
  assert.equal(isBackupFileName(backup.fileName), true)
  assert.ok(backup.sizeBytes > 1024)
  const key = `sentrava/backups/${backup.fileName}`
  assert.ok(fakeS3.objects.has(key), 'backup snapshot should be uploaded to the cloud bucket')
  const cloudBytes = fakeS3.objects.get(key).body
  assert.equal(cloudBytes.subarray(0, 16).toString('utf8'), 'SQLite format 3\0')
  assert.equal(fakeS3.objects.get(key).contentType, 'application/vnd.sqlite3')

  const list = await api(baseUrl, '/api/system/backups')
  assert.equal(list.status, 200, JSON.stringify(list.data))
  assert.equal(list.data.cloudConfigured, true)
  assert.equal(list.data.warning, '')
  assert.ok(list.data.cloud.some((item) => item.fileName === backup.fileName && item.sizeBytes === backup.sizeBytes))
  assert.ok(list.data.local.some((item) => item.fileName === backup.fileName))

  const download = await api(baseUrl, `/api/system/backups/${encodeURIComponent(backup.fileName)}/download`)
  assert.equal(download.status, 200)
  assert.deepEqual(download.buffer, cloudBytes)
  assert.equal(download.headers.get('content-type'), 'application/vnd.sqlite3')
  assert.match(download.headers.get('content-disposition'), /^attachment; filename="sentrava-backup-/)
  const restoredPath = join(tempDir, 'restored-check.sqlite')
  writeFileSync(restoredPath, download.buffer)
  const restored = new DatabaseSync(restoredPath, { readOnly: true })
  try {
    assert.equal(Object.values(restored.prepare('PRAGMA integrity_check').get())[0], 'ok')
    assert.ok(restored.prepare('SELECT COUNT(*) AS count FROM records').get().count > 10)
    assert.ok(restored.prepare('SELECT COUNT(*) AS count FROM users').get().count >= 9)
  } finally {
    restored.close()
  }
  assert.equal((await api(baseUrl, '/api/system/backups/not-a-backup.sqlite/download')).status, 404)
  assert.equal((await api(baseUrl, '/api/system/backups/..%2F..%2Fcloud.sqlite/download')).status, 404)

  // Backup admin action is recorded in the audit trail for administrators.
  const audit = await api(baseUrl, '/api/audit?limit=20')
  assert.ok(audit.data.events.some((event) => event.action === 'database_backup_uploaded' && event.recordCode === backup.fileName))

  // A failed cloud upload creates the local snapshot but responds with an honest 502.
  fakeS3.state.mode = 'down'
  const failed = await api(baseUrl, '/api/system/backup', { method: 'POST' })
  assert.equal(failed.status, 502)
  assert.equal(failed.data.localBackupCreated, true)
  assert.match(failed.data.error, /uploading it to cloud storage failed/)
  const listWhileDown = await api(baseUrl, '/api/system/backups')
  assert.equal(listWhileDown.status, 200)
  assert.match(listWhileDown.data.warning, /only local snapshots are listed/)
  assert.ok(listWhileDown.data.local.length >= 2)
  fakeS3.state.mode = 'ok'

  // Restricted roles cannot trigger, list or download backups (and the UI hides those controls from them).
  const forbiddenCreate = await api(restrictedServer.baseUrl, '/api/system/backup', { method: 'POST' })
  assert.equal(forbiddenCreate.status, 403)
  const forbiddenList = await api(restrictedServer.baseUrl, '/api/system/backups')
  assert.equal(forbiddenList.status, 403)
  const forbiddenDownload = await api(restrictedServer.baseUrl, `/api/system/backups/${encodeURIComponent(backup.fileName)}/download`)
  assert.equal(forbiddenDownload.status, 403)
  // The storage status itself stays readable on System Health for every role.
  const restrictedSystem = await api(restrictedServer.baseUrl, '/api/system')
  assert.equal(restrictedSystem.status, 200)
  assert.equal(restrictedSystem.data.storage.cloud, true)
})

test('server refuses to start with an explicit cloud driver and missing credentials', async () => {
  const port = await freePort()
  const result = await runScript('server/index.mjs', [], { ...baseEnv(), SENTRAVA_STORAGE_DRIVER: 's3', SENTRAVA_S3_BUCKET: 'only-bucket-set', SENTRAVA_DB_PATH: join(tempDir, 'misconfigured.sqlite'), API_PORT: String(port) })
  assert.notEqual(result.status, 0)
  assert.match(`${result.stdout}${result.stderr}`, /SENTRAVA_S3_ENDPOINT, SENTRAVA_S3_ACCESS_KEY_ID, SENTRAVA_S3_SECRET_ACCESS_KEY/)
})

// ---------- Automatic database snapshots (hosts that wipe the disk on restart) ----------

async function waitFor(check, timeoutMs, label = 'condition') {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
  }
  throw new Error(`Timed out waiting for ${label}.`)
}

test('cloud sync uploads snapshots after changes and a fresh disk restores the newest one', async () => {
  const sync = { SENTRAVA_CLOUD_SYNC: 'true', SENTRAVA_CLOUD_SYNC_SECONDS: '5', SENTRAVA_S3_PREFIX: 'sync-test' }
  const snapshots = () => [...fakeS3.objects.keys()].filter((key) => key.startsWith('sync-test/backups/'))
  // No snapshot yet: the first server starts a new database and uploads it straight away.
  const first = await startServer('sync-first', { ...cloudEnv(fakeS3.endpoint, sync), SENTRAVA_BACKUP_DIR: join(tempDir, 'sync-first-backups') })
  await waitFor(() => /no snapshot yet/.test(first.output()), 5000, 'the first-snapshot notice')
  await waitFor(() => snapshots().length >= 1, 20000, 'the first snapshot')
  const created = await api(first.baseUrl, '/api/legal-documents', { method: 'POST', body: { title: 'Synced site licence', category: 'Statutory Licence' } })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const before = snapshots().length
  await waitFor(() => snapshots().length > before, 20000, 'a snapshot after the change')
  first.stop()
  await new Promise((resolveWait) => setTimeout(resolveWait, 300))

  // A second server on an empty disk restores that snapshot, so the new document is still there.
  const second = await startServer('sync-second', { ...cloudEnv(fakeS3.endpoint, sync), SENTRAVA_BACKUP_DIR: join(tempDir, 'sync-second-backups') })
  await waitFor(() => /Restored the database from cloud snapshot/.test(second.output()), 5000, 'the restore notice')
  const documents = await api(second.baseUrl, '/api/legal-documents')
  assert.equal(documents.status, 200)
  assert.ok(JSON.stringify(documents.data).includes('Synced site licence'))
  // Nothing changed on the second server, so it does not upload again.
  const settled = snapshots().length
  await new Promise((resolveWait) => setTimeout(resolveWait, 6000))
  assert.equal(snapshots().length, settled)
  second.stop()
})

test('a fresh server refuses to start empty when the cloud snapshots cannot be read', async () => {
  fakeS3.state.mode = 'down'
  try {
    const port = await freePort()
    const dbPath = join(tempDir, 'sync-down.sqlite')
    const result = await runScript('server/index.mjs', [], {
      ...baseEnv(), ...cloudEnv(fakeS3.endpoint, { SENTRAVA_CLOUD_SYNC: 'true', SENTRAVA_S3_PREFIX: 'sync-down', SENTRAVA_S3_TIMEOUT_MS: '2000' }),
      SENTRAVA_DB_PATH: dbPath, WHATSAPP_TUNNEL_INFO: join(tempDir, 'sync-down-tunnel.json'), API_PORT: String(port),
    })
    assert.notEqual(result.status, 0)
    assert.match(`${result.stdout}${result.stderr}`, /will not start with an empty database/)
    assert.equal(existsSync(dbPath), false)
  } finally {
    fakeS3.state.mode = 'ok'
  }
})
