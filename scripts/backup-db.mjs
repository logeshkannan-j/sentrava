#!/usr/bin/env node
/**
 * Create a consistent SQLite snapshot of the SENTRAVA database and, when free cloud object storage
 * is configured in .env, upload it to the bucket under <prefix>/backups/.
 *
 * Usage: npm run backup:db -- [--local-only] [--keep 14] [--db path/to/sentrava.sqlite]
 * Stop the API server first when copying a live database file by hand; this script is safe to run while it is running.
 */
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../server/store.mjs'
import { createObjectStorage } from '../server/object-storage.mjs'
import { DEFAULT_BACKUP_KEEP, createDatabaseBackup } from '../server/backup.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name, fallback = '') => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const localOnly = flag('--local-only')
const keepRaw = Number(option('--keep', String(DEFAULT_BACKUP_KEEP)))
const keep = Number.isInteger(keepRaw) && keepRaw > 0 ? keepRaw : DEFAULT_BACKUP_KEEP
const databasePath = resolve(root, option('--db', '') || process.env.SENTRAVA_DB_PATH || 'data/sentrava.sqlite')
const backupDir = resolve(root, process.env.SENTRAVA_BACKUP_DIR?.trim() || 'data/backups')

if (!existsSync(databasePath)) {
  console.error(`Backup failed: database file not found at ${databasePath}`)
  process.exit(1)
}

let storage
try {
  storage = createObjectStorage(process.env)
} catch (error) {
  console.error(`Backup failed: ${error.message}`)
  process.exit(1)
}

const store = createStore(databasePath, { seed: false })
try {
  const result = await createDatabaseBackup({ store, storage: localOnly ? null : storage, backupDir, keep })
  console.log(`Backup created: ${result.fileName}`)
  console.log(`  Local snapshot: ${result.filePath} (${result.sizeBytes} bytes)`)
  if (localOnly) console.log('  Cloud upload skipped (--local-only).')
  else if (!storage.cloud) console.log('  Cloud upload skipped: cloud storage is not configured in .env (set SENTRAVA_STORAGE_DRIVER=s3 and SENTRAVA_S3_*).')
  else if (result.uploaded) console.log(`  Uploaded to cloud: ${storage.bucket}/${result.key}`)
  else {
    console.error(`  Cloud upload failed: ${result.uploadError}`)
    process.exitCode = 1
  }
  if (result.prunedLocal.length) console.log(`  Pruned old local snapshots: ${result.prunedLocal.join(', ')}`)
  if (result.prunedCloud.length) console.log(`  Pruned old cloud snapshots: ${result.prunedCloud.join(', ')}`)
} catch (error) {
  console.error(`Backup failed: ${error.message}`)
  process.exitCode = 1
} finally {
  store.close()
}
