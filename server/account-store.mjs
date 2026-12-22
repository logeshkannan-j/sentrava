import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { hashPassword, verifyPassword } from './identity.mjs'
import { ACCESS_CODE_ALPHABET, ACCESS_CODE_LENGTH, accessTypeFor, formatAccessCode, normalizeAccessCode, normalizeEmail } from './auth-policy.mjs'

/** One-time email codes: 6 digits, valid for 10 minutes, at most 5 wrong tries. */
export const EMAIL_CODE_TTL_MINUTES = 10
export const EMAIL_CODE_MAX_ATTEMPTS = 5

const nowIso = () => new Date().toISOString()
const parseProjects = (value) => {
  try {
    const parsed = JSON.parse(value || '"*"')
    return Array.isArray(parsed) ? parsed.map(String) : '*'
  } catch { return '*' }
}
const codeHash = (id, code) => createHash('sha256').update(`${id}:${code}`).digest()
// Checked when the account does not exist, so a wrong username takes as long as a wrong password.
const DUMMY_PASSWORD_HASH = hashPassword('not-a-real-password-0')

function sameHash(expectedHex, actual) {
  const expected = Buffer.from(String(expectedHex ?? ''), 'hex')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

function newEmailCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

function newAccessCode() {
  let code = ''
  for (let index = 0; index < ACCESS_CODE_LENGTH; index += 1) code += ACCESS_CODE_ALPHABET[randomInt(0, ACCESS_CODE_ALPHABET.length)]
  return code
}

export function accessCodeStatus(row, at = nowIso()) {
  if (row.revoked_at) return 'revoked'
  if (row.used_at) return 'used'
  if (row.expires_at <= at) return 'expired'
  return 'waiting'
}

/**
 * Sign-in by email, password reset codes, site access codes and the first-time guide.
 * Shares the main database connection; `createStore` (server/store.mjs) wires it in.
 */
export function createAccountStore(db, { getUser, createUser, updateUser }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS access_codes (
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
      access_type TEXT NOT NULL, role TEXT NOT NULL, department TEXT NOT NULL, project_ids TEXT NOT NULL DEFAULT '"*"',
      created_by TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
      used_at TEXT, used_by_user_id TEXT NOT NULL DEFAULT '', used_by_username TEXT NOT NULL DEFAULT '',
      revoked_at TEXT, revoked_by TEXT NOT NULL DEFAULT '', last_emailed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS email_codes (
      id TEXT PRIMARY KEY, purpose TEXT NOT NULL, user_id TEXT NOT NULL DEFAULT '', access_code_id TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '', code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS email_codes_owner ON email_codes (purpose, user_id, access_code_id);
  `)
  const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map((column) => column.name))
  if (!userColumns.has('email')) db.exec("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''")
  if (!userColumns.has('tour_completed_at')) db.exec('ALTER TABLE users ADD COLUMN tour_completed_at TEXT')
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email)) WHERE email != ''")

  const transaction = (work) => {
    db.exec('BEGIN')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  // ---------- Accounts ----------

  function findUserRowForSignIn(identifier) {
    const value = String(identifier ?? '').trim()
    if (!value) return null
    return value.includes('@')
      ? db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(normalizeEmail(value)) ?? null
      : db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)').get(value) ?? null
  }

  /** The account a username or email points to (active or not), or null. */
  function findSignInAccount(identifier, { activeOnly = false } = {}) {
    const row = findUserRowForSignIn(identifier)
    if (!row || (activeOnly && !row.active)) return null
    return getUser(row.id)
  }

  function findUserByEmail(email) {
    const clean = normalizeEmail(email)
    if (!clean) return null
    const row = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?)').get(clean)
    return row ? getUser(row.id) : null
  }

  /** Check a username-or-email and password. Never says which part was wrong. */
  function verifySignIn(identifier, password) {
    const row = findUserRowForSignIn(identifier)
    if (!row) {
      verifyPassword(String(password ?? ''), DUMMY_PASSWORD_HASH)
      return { status: 'wrong', userId: null }
    }
    if (!verifyPassword(String(password ?? ''), row.password_hash)) return { status: 'wrong', userId: row.id }
    if (!row.active) return { status: 'inactive', userId: row.id }
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), row.id)
    return { status: 'ok', userId: row.id, user: getUser(row.id) }
  }

  /** Remember when a person last signed in (also after a password reset or account activation). */
  function markSignedIn(userId) {
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), userId)
    return getUser(userId)
  }

  function setUserEmail(userId, email) {
    const clean = normalizeEmail(email)
    try {
      db.prepare('UPDATE users SET email = ? WHERE id = ?').run(clean, userId)
    } catch (error) {
      if (/UNIQUE/i.test(String(error?.message ?? ''))) throw Object.assign(new Error('Another account already uses this email address.'), { status: 409 })
      throw error
    }
    return getUser(userId)
  }

  function setTourCompleted(userId, done = true) {
    db.prepare('UPDATE users SET tour_completed_at = ? WHERE id = ?').run(done ? nowIso() : null, userId)
    return getUser(userId)
  }

  // ---------- One-time email codes ----------

  function issueEmailCode({ purpose, userId = '', accessCodeId = '', email }) {
    const id = randomUUID()
    const code = newEmailCode()
    const created = new Date()
    const expires = new Date(created.getTime() + EMAIL_CODE_TTL_MINUTES * 60_000)
    transaction(() => {
      // Only the newest code works: asking again cancels the earlier ones.
      db.prepare('UPDATE email_codes SET used_at = ? WHERE purpose = ? AND user_id = ? AND access_code_id = ? AND used_at IS NULL')
        .run(created.toISOString(), purpose, userId, accessCodeId)
      db.prepare('DELETE FROM email_codes WHERE expires_at <= ?').run(new Date(created.getTime() - 86_400_000).toISOString())
      db.prepare('INSERT INTO email_codes (id, purpose, user_id, access_code_id, email, code_hash, attempts, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)')
        .run(id, purpose, userId, accessCodeId, normalizeEmail(email), codeHash(id, code).toString('hex'), created.toISOString(), expires.toISOString())
    })
    return { code, expiresAt: expires.toISOString() }
  }

  /** 'ok' or 'invalid'. A wrong try counts; the fifth wrong try cancels the code. */
  function checkEmailCode({ purpose, userId = '', accessCodeId = '', email = null, code, consume = false }) {
    const clean = String(code ?? '').replace(/\s+/g, '')
    if (!/^\d{6}$/.test(clean)) return 'invalid'
    const at = nowIso()
    const row = db.prepare(`SELECT * FROM email_codes WHERE purpose = ? AND user_id = ? AND access_code_id = ? AND used_at IS NULL AND expires_at > ?
      ORDER BY created_at DESC LIMIT 1`).get(purpose, userId, accessCodeId, at)
    if (!row || row.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return 'invalid'
    if (email !== null && row.email !== normalizeEmail(email)) return 'invalid'
    if (!sameHash(row.code_hash, codeHash(row.id, clean))) {
      const attempts = row.attempts + 1
      db.prepare('UPDATE email_codes SET attempts = ?, used_at = ? WHERE id = ?').run(attempts, attempts >= EMAIL_CODE_MAX_ATTEMPTS ? at : null, row.id)
      return 'invalid'
    }
    if (consume) db.prepare('UPDATE email_codes SET used_at = ? WHERE id = ?').run(at, row.id)
    return 'ok'
  }

  const createResetCode = (userId, email) => issueEmailCode({ purpose: 'reset', userId, email })

  /** Use a reset code and set the new password; every session of the account is signed out. */
  function resetPasswordWithCode(userId, code, password) {
    return transaction(() => {
      if (checkEmailCode({ purpose: 'reset', userId, code, consume: true }) !== 'ok') return null
      return updateUser(userId, { password })
    })
  }

  // ---------- Site access codes ----------

  const toAccessCode = (row, at = nowIso()) => ({
    id: row.id, code: formatAccessCode(row.code), name: row.name, email: row.email,
    accessType: row.access_type, accessLabel: accessTypeFor(row.access_type)?.label ?? row.access_type,
    role: row.role, department: row.department, projectIds: parseProjects(row.project_ids),
    status: accessCodeStatus(row, at), createdAt: row.created_at, createdBy: row.created_by, createdByName: row.created_by_name,
    expiresAt: row.expires_at, usedAt: row.used_at ?? null, usedByUsername: row.used_by_username || null,
    revokedAt: row.revoked_at ?? null, lastEmailedAt: row.last_emailed_at ?? null,
  })

  function listAccessCodes() {
    const at = nowIso()
    return db.prepare('SELECT * FROM access_codes ORDER BY created_at DESC, rowid DESC').all().map((row) => toAccessCode(row, at))
  }

  function getAccessCode(id) {
    const row = db.prepare('SELECT * FROM access_codes WHERE id = ?').get(id)
    return row ? toAccessCode(row) : null
  }

  function findAccessCode(code) {
    const clean = normalizeAccessCode(code)
    if (clean.length !== ACCESS_CODE_LENGTH) return null
    const row = db.prepare('SELECT * FROM access_codes WHERE code = ?').get(clean)
    return row ? toAccessCode(row) : null
  }

  function createAccessCode({ name, email = '', accessType, role, department, projectIds = '*', expiresAt, createdBy = '', createdByName = '' }) {
    const id = randomUUID()
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const code = newAccessCode()
      if (db.prepare('SELECT 1 FROM access_codes WHERE code = ?').get(code)) continue
      db.prepare(`INSERT INTO access_codes (id, code, name, email, access_type, role, department, project_ids, created_by, created_by_name, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, code, name, normalizeEmail(email), accessType, role, department, JSON.stringify(projectIds), createdBy, createdByName, nowIso(), expiresAt)
      return getAccessCode(id)
    }
    throw new Error('Could not create a unique access code.')
  }

  function revokeAccessCode(id, revokedBy = '') {
    db.prepare('UPDATE access_codes SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL AND used_at IS NULL').run(nowIso(), revokedBy, id)
    return getAccessCode(id)
  }

  function markAccessCodeEmailed(id) {
    db.prepare('UPDATE access_codes SET last_emailed_at = ? WHERE id = ?').run(nowIso(), id)
    return getAccessCode(id)
  }

  const createActivationCode = (accessCodeId, email) => issueEmailCode({ purpose: 'activate', accessCodeId, email })
  const checkActivationCode = (accessCodeId, email, code) => checkEmailCode({ purpose: 'activate', accessCodeId, email, code })

  /**
   * Create the account an access code allows, in one step: the code is marked used and the email code
   * (when email is set up) is spent, or nothing changes at all.
   */
  function activateAccount({ accessCodeId, email = '', verificationCode = null, username, password, displayName, projectIds }) {
    return transaction(() => {
      const row = db.prepare('SELECT * FROM access_codes WHERE id = ?').get(accessCodeId)
      if (!row || accessCodeStatus(row) !== 'waiting') throw Object.assign(new Error('This access code can no longer be used.'), { status: 409 })
      if (verificationCode !== null && checkEmailCode({ purpose: 'activate', accessCodeId, email, code: verificationCode, consume: true }) !== 'ok') {
        throw Object.assign(new Error('That email code is not right or has expired.'), { status: 400, code: 'BAD_EMAIL_CODE' })
      }
      const user = createUser({ username, displayName: displayName || row.name, department: row.department, role: row.role, password, projectIds, active: true })
      if (email) db.prepare('UPDATE users SET email = ? WHERE id = ?').run(normalizeEmail(email), user.id)
      db.prepare('UPDATE access_codes SET used_at = ?, used_by_user_id = ?, used_by_username = ? WHERE id = ?').run(nowIso(), user.id, user.username, accessCodeId)
      return getUser(user.id)
    })
  }

  return {
    findSignInAccount, findUserByEmail, verifySignIn, markSignedIn, setUserEmail, setTourCompleted,
    createResetCode, resetPasswordWithCode,
    listAccessCodes, getAccessCode, findAccessCode, createAccessCode, revokeAccessCode, markAccessCodeEmailed,
    createActivationCode, checkActivationCode, activateAccount,
  }
}
