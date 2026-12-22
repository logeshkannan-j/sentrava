import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Database backup helpers: consistent SQLite snapshots via VACUUM INTO, with optional upload
 * of each snapshot to the configured S3-compatible cloud bucket (same bucket as documents).
 */

export const DEFAULT_BACKUP_KEEP = 14
const BACKUP_NAME_PATTERN = /^sentrava-backup-(\d{8}T\d{6}Z)(?:-(\d+))?\.sqlite$/
const BACKUP_CONTENT_TYPE = 'application/vnd.sqlite3'

const backupStamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

/** True when `name` is a plain backup file name produced by this module (no path separators). */
export function isBackupFileName(name) {
  return BACKUP_NAME_PATTERN.test(String(name ?? ''))
}

/** Chronological order for backup names: timestamp first, then the same-second suffix (`-2` is newer than none). */
export function compareBackupNames(a, b) {
  const left = BACKUP_NAME_PATTERN.exec(String(a ?? ''))
  const right = BACKUP_NAME_PATTERN.exec(String(b ?? ''))
  const leftStamp = left?.[1] ?? ''
  const rightStamp = right?.[1] ?? ''
  if (leftStamp !== rightStamp) return leftStamp < rightStamp ? -1 : 1
  const leftSuffix = left?.[2] ? Number(left[2]) : 1
  const rightSuffix = right?.[2] ? Number(right[2]) : 1
  return leftSuffix - rightSuffix
}

/** Cloud object key for a backup file. */
export function backupObjectKey(prefix, fileName) {
  return `${String(prefix ?? 'sentrava').replace(/\/+$/, '')}/backups/${fileName}`
}

function nextBackupName(backupDir, now) {
  const stamp = backupStamp(now)
  let fileName = `sentrava-backup-${stamp}.sqlite`
  let suffix = 1
  while (existsSync(join(backupDir, fileName))) {
    suffix += 1
    fileName = `sentrava-backup-${stamp}-${suffix}.sqlite`
  }
  return fileName
}

/** Delete the oldest local snapshots so at most `keep` remain. Returns the removed file names. */
export function pruneLocalBackups(backupDir, keep = DEFAULT_BACKUP_KEEP) {
  if (!Number.isInteger(keep) || keep < 1) return []
  let names = []
  try {
    names = readdirSync(backupDir).filter(isBackupFileName).sort((a, b) => compareBackupNames(b, a))
  } catch {
    return []
  }
  const removed = []
  for (const name of names.slice(keep)) {
    try {
      unlinkSync(join(backupDir, name))
      removed.push(name)
    } catch {
      // Ignore files that are locked or already gone; the next backup run retries pruning.
    }
  }
  return removed
}

/** Delete the oldest cloud backups so at most `keep` remain. Returns the removed file names. */
export async function pruneCloudBackups(storage, keep = DEFAULT_BACKUP_KEEP) {
  if (!storage?.cloud || !Number.isInteger(keep) || keep < 1) return []
  const listed = await storage.list(`${storage.prefix}/backups/`)
  const backups = listed
    .map((item) => ({ key: item.key, fileName: String(item.key).split('/').pop() ?? '' }))
    .filter((item) => isBackupFileName(item.fileName))
    .sort((a, b) => compareBackupNames(b.fileName, a.fileName))
  const removed = []
  for (const item of backups.slice(keep)) {
    await storage.remove(item.key)
    removed.push(item.fileName)
  }
  return removed
}

/**
 * Create a consistent snapshot of the live database in `backupDir` and, when cloud storage is
 * configured (and `localOnly` is not set), upload it to `<prefix>/backups/`.
 * The local copy is always kept; upload failures are reported in `uploadError` without deleting it.
 */
export async function createDatabaseBackup({ store, storage = null, backupDir, keep = DEFAULT_BACKUP_KEEP, now = new Date(), localOnly = false }) {
  if (!backupDir) throw new Error('backupDir is required to create a database backup.')
  mkdirSync(backupDir, { recursive: true })
  const fileName = nextBackupName(backupDir, now)
  const filePath = join(backupDir, fileName)
  store.backupTo(filePath)
  const sizeBytes = statSync(filePath).size
  const result = {
    fileName, filePath, sizeBytes, createdAt: now.toISOString(), uploaded: false, key: '', uploadError: '',
    prunedLocal: [], prunedCloud: [],
  }
  if (storage?.cloud && !localOnly) {
    const key = backupObjectKey(storage.prefix, fileName)
    try {
      await storage.put(key, readFileSync(filePath), BACKUP_CONTENT_TYPE)
      result.uploaded = true
      result.key = key
    } catch (error) {
      result.uploadError = error?.message ?? 'Cloud upload failed.'
    }
  }
  result.prunedLocal = pruneLocalBackups(backupDir, keep)
  if (result.uploaded) {
    try {
      result.prunedCloud = await pruneCloudBackups(storage, keep)
    } catch {
      // Pruning old snapshots is best-effort; the new backup is already safely uploaded.
    }
  }
  return result
}

/** List local snapshot files, newest first. */
export function listLocalBackups(backupDir) {
  let names = []
  try {
    names = readdirSync(backupDir).filter(isBackupFileName).sort((a, b) => compareBackupNames(b, a))
  } catch {
    return []
  }
  return names.map((fileName) => {
    const stats = statSync(join(backupDir, fileName))
    return { fileName, sizeBytes: stats.size, modifiedAt: stats.mtime.toISOString(), location: 'local' }
  })
}

/** List cloud snapshots under `<prefix>/backups/`, newest first. */
export async function listCloudBackups(storage) {
  if (!storage?.cloud) return []
  const listed = await storage.list(`${storage.prefix}/backups/`)
  return listed
    .map((item) => ({
      fileName: String(item.key).split('/').pop() ?? '', key: item.key, sizeBytes: item.sizeBytes ?? 0,
      modifiedAt: item.lastModified || '', location: 'cloud',
    }))
    .filter((item) => isBackupFileName(item.fileName))
    .sort((a, b) => compareBackupNames(b.fileName, a.fileName))
}

/**
 * Read one backup file: cloud copy first when cloud storage is configured (falling back to the
 * local snapshot folder), otherwise the local snapshot folder only. Returns null when missing.
 */
export async function readBackupFile({ storage = null, backupDir, fileName }) {
  if (!isBackupFileName(fileName)) return null
  if (storage?.cloud) {
    try {
      const bytes = await storage.get(backupObjectKey(storage.prefix, fileName))
      return { fileName, bytes, source: 'cloud' }
    } catch (error) {
      if (error?.status !== 404 && error?.code !== 'NoSuchKey') throw error
    }
  }
  const localPath = join(backupDir, fileName)
  if (!existsSync(localPath)) return null
  return { fileName, bytes: readFileSync(localPath), source: 'local' }
}
