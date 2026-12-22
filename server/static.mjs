// Serves the built web app (dist/) from the API server, so SENTRAVA can be hosted as a single web service.
// Text files go out pre-compressed when scripts/precompress.mjs wrote .br/.gz copies at build time. Nothing is
// compressed while serving, so a small hosting instance stays responsive on the first visit after it wakes up.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { COMPRESSIBLE } from '../scripts/precompress.mjs'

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

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
}

// Pre-compressed copies, best first: [content-encoding, file suffix, test on the Accept-Encoding header].
const VARIANTS = [
  ['br', '.br', /\bbr\b/],
  ['gzip', '.gz', /\bgzip\b/],
]

/**
 * Returns a request handler for the built app in `distDir`, or null when the app has not been built.
 * The handler answers GET and HEAD requests and returns true when it sent a response.
 */
export function createStaticApp(distDir) {
  const root = resolve(distDir)
  const indexPath = join(root, 'index.html')
  if (!existsSync(indexPath)) return null

  function fileInfo(filePath) {
    try {
      const stats = statSync(filePath)
      return stats.isFile() ? stats : null
    } catch {
      return null
    }
  }

  function etagFor(stats, encoding) {
    return `"${stats.size.toString(36)}-${Math.trunc(stats.mtimeMs).toString(36)}${encoding ? `-${encoding}` : ''}"`
  }

  // The smallest pre-compressed copy the browser accepts, ignoring copies older than the file itself.
  function pickVariant(request, filePath, stats) {
    const accepted = String(request.headers['accept-encoding'] ?? '').toLowerCase()
    for (const [encoding, suffix, test] of VARIANTS) {
      if (!test.test(accepted)) continue
      const variantStats = fileInfo(filePath + suffix)
      if (variantStats && variantStats.mtimeMs >= stats.mtimeMs) return { encoding, path: filePath + suffix, stats: variantStats }
    }
    return null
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
    const compressible = COMPRESSIBLE.has(extension)
    const variant = compressible ? pickVariant(request, filePath, stats) : null
    const etag = etagFor(stats, variant?.encoding)
    const headers = {
      ...SECURITY_HEADERS,
      'content-type': TYPES[extension] ?? 'application/octet-stream',
      // Vite fingerprints everything under /assets/, so those files can be cached for a year.
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      etag,
    }
    if (compressible) headers.vary = 'accept-encoding'

    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304, headers)
      response.end()
      return true
    }

    if (variant) headers['content-encoding'] = variant.encoding
    headers['content-length'] = variant ? variant.stats.size : stats.size
    response.writeHead(200, headers)
    if (request.method === 'HEAD') {
      response.end()
      return true
    }
    const stream = createReadStream(variant ? variant.path : filePath)
    stream.on('error', () => response.destroy())
    stream.pipe(response)
    return true
  }
}
