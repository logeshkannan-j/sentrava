import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { createStaticApp } from './static.mjs'
import { precompressDir } from '../scripts/precompress.mjs'

const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-static-'))
const dist = join(tempDir, 'dist')
mkdirSync(join(dist, 'assets'), { recursive: true })
mkdirSync(join(dist, 'downloads'), { recursive: true })
const indexHtml = '<!doctype html><html><head><title>SENTRAVA</title></head><body><div id="root"></div></body></html>'
const appJs = `export const rows = ${JSON.stringify(Array.from({ length: 200 }, (_, index) => ({ id: index, label: `Permit ${index}` })))}\n`
const plainJs = `export const notes = ${JSON.stringify(Array.from({ length: 120 }, (_, index) => `Toolbox talk ${index}`))}\n`
const pdfBytes = Buffer.from('%PDF-1.4 fake form for tests')
writeFileSync(join(dist, 'index.html'), indexHtml)
writeFileSync(join(dist, 'assets', 'app-abc123.js'), appJs)
writeFileSync(join(dist, 'downloads', 'form.pdf'), pdfBytes)
writeFileSync(join(tempDir, 'secret.txt'), 'outside the web app')
const precompressed = precompressDir(dist)
// Written after the build step, so it has no pre-compressed copies.
writeFileSync(join(dist, 'assets', 'plain-def456.js'), plainJs)
// A pre-compressed copy older than its file must be ignored.
writeFileSync(join(dist, 'assets', 'stale-789.js'), plainJs)
writeFileSync(join(dist, 'assets', 'stale-789.js.br'), 'old content')
utimesSync(join(dist, 'assets', 'stale-789.js.br'), new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'))

const serveStatic = createStaticApp(dist)
const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (serveStatic(request, response, url)) return
  response.writeHead(404, { 'content-type': 'text/plain' })
  response.end('not found')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()

after(() => {
  server.close()
  rmSync(tempDir, { recursive: true, force: true })
})

/** Raw HTTP request, so paths are sent exactly as written and bodies are not decompressed. */
function get(path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('createStaticApp returns null when the app has not been built', () => {
  const empty = join(tempDir, 'not-built')
  mkdirSync(empty, { recursive: true })
  assert.equal(createStaticApp(empty), null)
})

test('precompressDir writes brotli and gzip copies of text files and skips tiny ones', () => {
  assert.equal(precompressed.files, 1)
  assert.ok(existsSync(join(dist, 'assets', 'app-abc123.js.br')))
  assert.ok(existsSync(join(dist, 'assets', 'app-abc123.js.gz')))
  assert.equal(existsSync(join(dist, 'index.html.br')), false, 'files under 1 KB are left alone')
  assert.equal(existsSync(join(dist, 'downloads', 'form.pdf.br')), false, 'PDFs are not compressed again')
  assert.ok(precompressed.brotliBytes < precompressed.bytes)
})

test('serves the app shell at / without long caching', async () => {
  const response = await get('/')
  assert.equal(response.status, 200)
  assert.match(response.headers['content-type'], /^text\/html/)
  assert.equal(response.headers['cache-control'], 'no-cache')
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
  assert.equal(response.body.toString(), indexHtml)
})

test('answers app routes without a file extension with the app shell', async () => {
  const response = await get('/permits/PTW-2026-196')
  assert.equal(response.status, 200)
  assert.equal(response.body.toString(), indexHtml)
})

test('returns 404 for missing files that have an extension', async () => {
  assert.equal((await get('/assets/missing-123.js')).status, 404)
  assert.equal((await get('/favicon.ico')).status, 404)
})

test('sends the pre-compressed copy the browser accepts and caches assets for a year', async () => {
  const brotli = await get('/assets/app-abc123.js', { headers: { 'accept-encoding': 'gzip, deflate, br' } })
  assert.equal(brotli.status, 200)
  assert.match(brotli.headers['content-type'], /^text\/javascript/)
  assert.equal(brotli.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(brotli.headers['content-encoding'], 'br')
  assert.equal(brotli.headers.vary, 'accept-encoding')
  assert.equal(Number(brotli.headers['content-length']), brotli.body.length)
  assert.ok(brotli.body.length < Buffer.byteLength(appJs))
  assert.equal(brotliDecompressSync(brotli.body).toString(), appJs)

  const gzip = await get('/assets/app-abc123.js', { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(gzip.headers['content-encoding'], 'gzip')
  assert.equal(gunzipSync(gzip.body).toString(), appJs)

  const plain = await get('/assets/app-abc123.js')
  assert.equal(plain.headers['content-encoding'], undefined)
  assert.equal(plain.body.toString(), appJs)
})

test('never compresses while serving: files without a pre-compressed copy go out as they are', async () => {
  const response = await get('/assets/plain-def456.js', { headers: { 'accept-encoding': 'br, gzip' } })
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-encoding'], undefined)
  assert.equal(response.body.toString(), plainJs)
})

test('ignores a pre-compressed copy that is older than its file', async () => {
  const response = await get('/assets/stale-789.js', { headers: { 'accept-encoding': 'br' } })
  assert.equal(response.headers['content-encoding'], undefined)
  assert.equal(response.body.toString(), plainJs)
})

test('answers 304 when the browser already has the current copy', async () => {
  const first = await get('/assets/app-abc123.js', { headers: { 'accept-encoding': 'br' } })
  assert.ok(first.headers.etag)
  const again = await get('/assets/app-abc123.js', { headers: { 'accept-encoding': 'br', 'if-none-match': first.headers.etag } })
  assert.equal(again.status, 304)
  assert.equal(again.body.length, 0)
  const otherEncoding = await get('/assets/app-abc123.js', { headers: { 'accept-encoding': 'gzip', 'if-none-match': first.headers.etag } })
  assert.equal(otherEncoding.status, 200, 'a brotli ETag does not match the gzip copy')
})

test('streams downloads such as PDFs with the right type and length', async () => {
  const response = await get('/downloads/form.pdf', { headers: { 'accept-encoding': 'br, gzip' } })
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'application/pdf')
  assert.equal(response.headers['content-encoding'], undefined)
  assert.equal(Number(response.headers['content-length']), pdfBytes.length)
  assert.deepEqual(response.body, pdfBytes)
})

test('HEAD requests get headers without a body', async () => {
  const response = await get('/downloads/form.pdf', { method: 'HEAD' })
  assert.equal(response.status, 200)
  assert.equal(Number(response.headers['content-length']), pdfBytes.length)
  assert.equal(response.body.length, 0)
})

test('never serves files from outside the app folder', async () => {
  for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/assets/..%2f..%2fsecret.txt', '/%00index.html']) {
    const response = await get(path)
    assert.notEqual(response.body.toString(), 'outside the web app', `${path} leaked a file`)
    assert.ok(response.status === 404 || response.body.toString() === indexHtml, `${path} answered ${response.status}`)
  }
})

test('leaves other methods to the API', async () => {
  const response = await get('/', { method: 'POST' })
  assert.equal(response.status, 404)
})
