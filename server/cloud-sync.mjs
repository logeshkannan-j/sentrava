// Keeps the SQLite database safe on hosts that wipe the disk on every restart (such as Render's free plan):
// before start-up the newest cloud snapshot is restored, and while running a new snapshot is uploaded
// shortly after data changes, plus a last one when the server is asked to stop.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DEFAULT_BACKUP_KEEP, createDatabaseBackup, listCloudBackups, readBackupFile } from './backup.mjs'

const SQLITE_HEADER = 'SQLite format 3\u0000'
const DEFAULT_SYNC_SECONDS = 60
const MIN_SYNC_SECONDS = 5

/**
 * SENTRAVA_CLOUD_SYNC is on by default whenever cloud storage is configured; "false" turns it off.
 * SENTRAVA_CLOUD_SYNC_SECONDS is the shortest gap between two uploads (default 60).
 */
export function cloudSyncSettings(env, storage) {
  const raw = String(env.SENTRAVA_CLOUD_SYNC ?? '').trim().toLowerCase()
  const enabled = Boolean(storage?.cloud) && !['false', 'off', '0', 'no'].includes(raw)
  const seconds = Number(env.SENTRAVA_CLOUD_SYNC_SECONDS)
  const keep = Number(env.SENTRAVA_CLOUD_SYNC_KEEP)
  return {
    enabled,
    intervalMs: (Number.isFinite(seconds) && seconds >= MIN_SYNC_SECONDS ? seconds : DEFAULT_SYNC_SECONDS) * 1000,
    keep: Number.isInteger(keep) && keep >= 2 ? keep : DEFAULT_BACKUP_KEEP,
  }
}

/**
 * Restore the newest cloud snapshot when the database file is missing (a fresh host disk).
 * Throws when the cloud can't be read, so the server never starts empty and then uploads that
 * empty database over the real one.
 */
export async function restoreLatestSnapshot({ storage, databasePath, backupDir }) {
  if (existsSync(databasePath) && statSync(databasePath).size > 0) return { restored: false, reason: 'exists' }
  let backups
  try {
    backups = await listCloudBackups(storage)
  } catch (error) {
    throw new Error(`Could not read the database snapshots from cloud storage, so SENTRAVA will not start with an empty database: ${error?.message ?? error}`)
  }
  if (!backups.length) return { restored: false, reason: 'none' }
  const newest = backups[0]
  const file = await readBackupFile({ storage, backupDir, fileName: newest.fileName })
  if (!file?.bytes?.length) throw new Error(`The newest cloud snapshot (${newest.fileName}) could not be downloaded.`)
  if (file.bytes.subarray(0, SQLITE_HEADER.length).toString('latin1') !== SQLITE_HEADER) {
    throw new Error(`The newest cloud snapshot (${newest.fileName}) is not a SQLite database.`)
  }
  mkdirSync(dirname(databasePath), { recursive: true })
  writeFileSync(databasePath, file.bytes)
  return { restored: true, reason: 'restored', fileName: newest.fileName, sizeBytes: file.bytes.length }
}

/**
 * Upload a snapshot whenever the database has changed, at most once per interval.
 * `uploadNow` forces the first upload (used when the cloud has no snapshot yet).
 */
export function startCloudSync({ store, storage, backupDir, intervalMs, keep, uploadNow = false, log = console }) {
  let synced = uploadNow ? -1 : store.totalChanges()
  let lastAttempt = 0
  let running = null
  let failures = 0

  async function upload() {
    const changes = store.totalChanges()
    if (changes === synced) return { uploaded: false, reason: 'unchanged' }
    lastAttempt = Date.now()
    // The snapshot is taken synchronously right after reading the counter, so it holds exactly `changes`.
    const result = await createDatabaseBackup({ store, storage, backupDir, keep })
    if (result.uploaded) {
      synced = changes
      if (failures) log.log(`Cloud database snapshot uploaded again after ${failures} failed attempt(s).`)
      failures = 0
    } else {
      failures += 1
      log.error(`Cloud database snapshot upload failed (attempt ${failures}): ${result.uploadError || 'unknown error'}`)
    }
    return result
  }

  function run() {
    if (!running) running = upload().catch((error) => { failures += 1; log.error('Cloud database snapshot failed:', error?.message ?? error) }).finally(() => { running = null })
    return running
  }

  const timer = setInterval(() => {
    if (running || store.totalChanges() === synced) return
    if (Date.now() - lastAttempt < intervalMs) return
    run()
  }, Math.min(intervalMs, 15000))
  timer.unref?.()

  return {
    /** Upload any unsaved changes now (on shutdown). Gives up after `timeoutMs`. */
    async flush(timeoutMs = 20000) {
      clearInterval(timer)
      if (running) await running
      if (store.totalChanges() === synced) return true
      let timeout
      const done = await Promise.race([
        run().then(() => store.totalChanges() === synced),
        new Promise((resolveWait) => { timeout = setTimeout(() => resolveWait(false), timeoutMs) }),
      ])
      clearTimeout(timeout)
      return done
    },
    status: () => ({ synced, failures, pending: store.totalChanges() !== synced }),
  }
}
