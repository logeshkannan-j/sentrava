// Writes .br and .gz copies of the text files in the built app, so the server never compresses while serving.
// A small hosting instance (Render's free plan has a tenth of a CPU) would otherwise stall on the first visit.
// Usage: node scripts/precompress.mjs [folder]   (default: dist)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib'

/** Text formats worth compressing; images, fonts and office files are already compressed. */
export const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.webmanifest', '.txt', '.svg', '.ico'])
const MIN_BYTES = 1024

export function precompressDir(folder) {
  const totals = { files: 0, bytes: 0, brotliBytes: 0 }
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        walk(path)
        continue
      }
      if (!COMPRESSIBLE.has(extname(entry.name).toLowerCase())) continue
      const body = readFileSync(path)
      if (body.length < MIN_BYTES) continue
      const brotli = brotliCompressSync(body, {
        params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_MODE]: zlib.BROTLI_MODE_TEXT, [zlib.BROTLI_PARAM_SIZE_HINT]: body.length },
      })
      const gzip = gzipSync(body, { level: 9 })
      if (brotli.length < body.length) writeFileSync(`${path}.br`, brotli)
      if (gzip.length < body.length) writeFileSync(`${path}.gz`, gzip)
      totals.files += 1
      totals.bytes += body.length
      totals.brotliBytes += Math.min(brotli.length, body.length)
    }
  }
  walk(resolve(folder))
  return totals
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2] ?? 'dist'
  const started = Date.now()
  const { files, bytes, brotliBytes } = precompressDir(folder)
  const mb = (value) => (value / 1048576).toFixed(2)
  console.log(`Pre-compressed ${files} files in ${folder}: ${mb(bytes)} MB, or ${mb(brotliBytes)} MB with brotli (${Date.now() - started} ms).`)
}
