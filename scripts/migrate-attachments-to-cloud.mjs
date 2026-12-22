#!/usr/bin/env node
/**
 * Move document copies and induction files that are still stored as SQLite BLOBs into the configured
 * S3-compatible cloud bucket. Safe to re-run: rows already in the cloud are skipped, and a row is
 * only marked as moved after its upload succeeded.
 *
 * Usage: npm run storage:migrate -- [--dry-run] [--db path/to/sentrava.sqlite]
 */
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../server/store.mjs'
import { attachmentObjectKey, createObjectStorage } from '../server/object-storage.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (name, fallback = '') => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const dryRun = args.includes('--dry-run')
const databasePath = resolve(root, option('--db', '') || process.env.SENTRAVA_DB_PATH || 'data/sentrava.sqlite')

if (!existsSync(databasePath)) {
  console.error(`Migration failed: database file not found at ${databasePath}`)
  process.exit(1)
}

let storage
try {
  storage = createObjectStorage(process.env)
} catch (error) {
  console.error(`Migration failed: ${error.message}`)
  process.exit(1)
}
if (!storage.cloud) {
  console.error('Migration failed: cloud storage is not configured. Set SENTRAVA_STORAGE_DRIVER=s3 and the SENTRAVA_S3_* variables in .env first.')
  process.exit(1)
}

const store = createStore(databasePath, { seed: false })
try {
  const pending = store.listSqliteAttachments()
  if (!pending.length) {
    console.log('Nothing to move: every stored attachment is already in cloud storage.')
    process.exit(0)
  }
  let moved = 0
  let movedBytes = 0
  let failed = 0
  for (const row of pending) {
    const key = attachmentObjectKey(storage.prefix, { projectId: row.project_id, entityType: row.entity_type, attachmentId: row.id, fileName: row.file_name })
    if (dryRun) {
      console.log(`[dry-run] would upload ${row.file_name} (${row.size_bytes} bytes) -> ${key}`)
      continue
    }
    try {
      await storage.put(key, row.content, row.mime_type)
      store.markAttachmentMoved(row.id, key)
      moved += 1
      movedBytes += row.size_bytes
      console.log(`moved ${row.file_name} (${row.size_bytes} bytes) -> ${key}`)
    } catch (error) {
      failed += 1
      console.error(`failed ${row.file_name}: ${error.message}`)
    }
  }
  if (dryRun) console.log(`Dry run: ${pending.length} attachment(s) still in SQLite would be moved to bucket "${storage.bucket}".`)
  else console.log(`Moved ${moved} of ${pending.length} attachment(s) (${movedBytes} bytes) to bucket "${storage.bucket}". Failures: ${failed}. Rows still local: ${pending.length - moved}.`)
  if (failed) process.exitCode = 1
} finally {
  store.close()
}
