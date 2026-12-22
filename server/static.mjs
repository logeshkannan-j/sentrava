// Serves the built web app (dist/) from the API server, so SENTRAVA can be hosted as a single web service.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xlsm': 'application/vnd.ms-excel.sheet.macroEnabled.12',
}
// Text formats worth compressing; images, fonts and office files are already compressed.
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.webmanifest', '.txt', '.svg', '.ico'])
const MIN_COMPRESS_BYTES = 1024

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
}

/**
 * Returns a request handler for the built app in `distDir`, or null when the app has not been built.
 * The handler answers GET and HEAD requests and returns true when it sent a response.
 */
export function createStaticApp(distDir) {
  const root = resolve(distDir)
  const indexPath = join(root, 'index.html')
  if (!existsSync(indexPath)) return null
  const textCache = new Map()

  function fileInfo(filePath) {
    try {
      const stats = statSync(filePath)
      return stats.isFile() ? stats : null
    } catch {
      return null
    }
  }

  // Text files are read once and kept with their compressed copies; the build output never changes while running.
  function cachedText(filePath, stats) {
    const etag = `"${stats.size.toString(36)}-${Math.trunc(stats.mtimeMs).toString(36)}"`
    const hit = textCache.get(filePath)
    if (hit && hit.etag === etag) return hit
    const body = readFileSync(filePath)
    const entry = { etag, body, br: null, gzip: null }
    if (body.length >= MIN_COMPRESS_BYTES) {
      entry.br = brotliCompressSync(body, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9, [zlib.BROTLI_PARAM_SIZE_HINT]: body.length } })
      entry.gzip = gzipSync(body, { level: 9 })
    }
    textCache.set(filePath, entry)
    return entry
  }

  function pickEncoding(request, entry) {
    const accepted = String(request.headers['accept-encoding'] ?? '').toLowerCase()
    if (entry.br && /\bbr\b/.test(accepted)) return ['br', entry.br]
    if (entry.gzip && /\bgzip\b/.test(accepted)) return ['gzip', entry.gzip]
    return [null, entry.body]
  }

  function resolveTarget(pathname) {
    if (pathname.includes('\0')) return null
    const target = resolve(root, `.${pathname}`)
    if (target !== root && !target.startsWith(root + sep)) return null
    return target
  }

  return function serveStatic(request, response, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return false
    let pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      return false
    }
    const target = resolveTarget(pathname)
    if (!target) return false

    let filePath = target
    let stats = fileInfo(filePath)
    if (!stats) {
      // Unknown paths without a file extension are app routes: answer with the app shell.
      if (extname(pathname)) return false
      filePath = indexPath
      stats = fileInfo(filePath)
      if (!stats) return false
    }

    const extension = extname(filePath).toLowerCase()
    const headers = {
      ...SECURITY_HEADERS,
      'content-type': TYPES[extension] ?? 'application/octet-stream',
      // Vite fingerprints everything under /assets/, so those files can be cached for a year.
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    }

    if (COMPRESSIBLE.has(extension)) {
      const entry = cachedText(filePath, stats)
      headers.etag = entry.etag
      headers.vary = 'accept-encoding'
      if (request.headers['if-none-match'] === entry.etag) {
        response.writeHead(304, headers)
        response.end()
        return true
      }
      const [encoding, body] = pickEncoding(request, entry)
      if (encoding) headers['content-encoding'] = encoding
      headers['content-length'] = body.length
      response.writeHead(200, headers)
      response.end(request.method === 'HEAD' ? undefined : body)
      return true
    }

    const etag = `"${stats.size.toString(36)}-${Math.trunc(stats.mtimeMs).toString(36)}"`
    headers.etag = etag
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304, headers)
      response.end()
      return true
    }
    headers['content-length'] = stats.size
    response.writeHead(200, headers)
    if (request.method === 'HEAD') {
      response.end()
      return true
    }
    const stream = createReadStream(filePath)
    stream.on('error', () => response.destroy())
    stream.pipe(response)
    return true
  }
}
