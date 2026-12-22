#!/usr/bin/env node
/**
 * Restore a SENTRAVA SQLite backup after validating it. Stop the API server before restoring.
 *
 * Usage:
 *   npm run restore:db -- path/to/sentrava-backup-20261222T101530Z.sqlite          (validate only)
 *   npm run restore:db -- path/to/backup.sqlite --yes                              (validate and replace the database)
 *   npm run restore:db -- --from-cloud sentrava-backup-20261222T101530Z.sqlite --yes
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createObjectStorage } from '../server/object-storage.mjs'
import { backupObjectKey, isBackupFileName } from '../server/backup.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name, fallback = '') => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const databasePath = resolve(root, option('--db', '') || process.env.SENTRAVA_DB_PATH || 'data/sentrava.sqlite')
const backupDir = resolve(root, process.env.SENTRAVA_BACKUP_DIR?.trim() || 'data/backups')
const positional = args.filter((arg, index) => !arg.startsWith('--') && !['--db', '--from-cloud'].includes(args[index - 1] ?? ''))
let sourceArg = option('--from-cloud', '') || positional[0] || ''
const confirmed = flag('--yes')

if (!sourceArg) {
  console.error('Usage: npm run restore:db -- <backup-file> [--yes]   or   npm run restore:db -- --from-cloud <backup-file-name> [--yes]')
  process.exit(1)
}

let sourcePath
let tempDownload = ''
if (option('--from-cloud', '')) {
  if (!isBackupFileName(sourceArg)) { console.error('Restore failed: --from-cloud expects a backup file name such as sentrava-backup-20261222T101530Z.sqlite.'); process.exit(1) }
  const storage = createObjectStorage(process.env)
  if (!storage.cloud) { console.error('Restore failed: cloud storage is not configured in .env.'); process.exit(1) }
  try {
    const bytes = await storage.get(backupObjectKey(storage.prefix, sourceArg))
    mkdirSync(backupDir, { recursive: true })
    tempDownload = join(backupDir, `.restore-download-${Date.now()}.sqlite`)
    writeFileSync(tempDownload, bytes)
    sourcePath = tempDownload
  } catch (error) {
    console.error(`Restore failed: could not download ${sourceArg} from cloud storage: ${error.message}`)
    process.exit(1)
  }
} else {
  sourcePath = resolve(process.cwd(), sourceArg)
  if (!existsSync(sourcePath)) { console.error(`Restore failed: backup file not found at ${sourcePath}`); process.exit(1) }
}

function validate(path) {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get()
    const result = integrity ? Object.values(integrity)[0] : 'unknown'
    if (String(result).toLowerCase() !== 'ok') throw new Error(`SQLite integrity check reported: ${result}`)
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name))
    const required = ['projects', 'records', 'users', 'sessions', 'attachments']
    const missing = required.filter((name) => !tables.has(name))
    if (missing.length) throw new Error(`not a SENTRAVA database backup (missing tables: ${missing.join(', ')})`)
    const counts = {
      users: db.prepare('SELECT COUNT(*) AS count FROM users').get().count,
      records: db.prepare('SELECT COUNT(*) AS count FROM records').get().count,
      attachments: db.prepare('SELECT COUNT(*) AS count FROM attachments').get().count,
    }
    return counts
  } finally {
    db.close()
  }
}

try {
  const counts = validate(sourcePath)
  const size = statSync(sourcePath).size
  console.log(`Backup validated: ${sourcePath}`)
  console.log(`  ${size} bytes · ${counts.users} users · ${counts.records} records · ${counts.attachments} attachments`)
  if (!confirmed) {
    console.log('Validation only. Stop the API server, then re-run with --yes to replace:')
    console.log(`  ${databasePath}`)
  } else {
    if (existsSync(databasePath)) {
      mkdirSync(backupDir, { recursive: true })
      const safety = join(backupDir, `pre-restore-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}.sqlite`)
      copyFileSync(databasePath, safety)
      console.log(`Current database saved to ${safety}`)
    }
    for (const suffix of ['-wal', '-shm']) rmSync(`${databasePath}${suffix}`, { force: true })
    mkdirSync(dirname(databasePath), { recursive: true })
    copyFileSync(sourcePath, databasePath)
    console.log(`Restored database to ${databasePath}. Restart the API server.`)
    console.log('Note: documents stored in cloud object storage stay in the bucket; only the SQLite rows are restored.')
  }
} catch (error) {
  console.error(`Restore failed: ${error.message}`)
  process.exitCode = 1
} finally {
  if (tempDownload) rmSync(tempDownload, { force: true })
}
