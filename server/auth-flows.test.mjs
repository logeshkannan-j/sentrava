import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer as createNetServer } from 'node:net'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACCESS_CODE_ALPHABET, passwordProblem, suggestUsername } from './auth-policy.mjs'
import { createRateLimiter } from './rate-limit.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = mkdtempSync(join(tmpdir(), 'sentrava-auth-test-'))
const children = []
const DEMO_PASSWORD = 'Sentrava@2026'
const bearer = (token) => ({ authorization: `Bearer ${token}` })
const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms))

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolvePort(port))
    })
  })
}

async function startServer(name, env = {}) {
  const port = await freePort()
  const outboxDir = join(tempDir, `${name}-outbox`)
  const dbPath = join(tempDir, `${name}.sqlite`)
  const child = spawn(process.execPath, [resolve(root, 'server/index.mjs')], {
    cwd: root,
    env: {
      ...process.env, OLLAMA_MODEL: '', AGENT_PROVIDER: '', SENTRAVA_AI_BASE_URL: '', SENTRAVA_AI_MODEL: '', SENTRAVA_AI_API_KEY: '', SENTRAVA_AI_CHAT: '', WHATSAPP_AGENT: '', WHATSAPP_WEBHOOK_PORT: '', HOST: '', SENTRAVA_SERVE_APP: '', SENTRAVA_DEMO_SIGN_IN: '',
      SMTP_HOST: '', SMTP_PORT: '', SMTP_SECURE: '', SMTP_USER: '', SMTP_PASS: '', MAIL_FROM: '', DEEPSEEK_API_KEY: '',
      SENTRAVA_WORKSPACE_FILE: 'none', SENTRAVA_AUTH_REQUIRED: 'true', SENTRAVA_TRUST_PROXY: 'true',
      ...env,
      SENTRAVA_DB_PATH: dbPath, SENTRAVA_OUTBOX_DIR: outboxDir, WHATSAPP_TUNNEL_INFO: join(tempDir, `${name}-tunnel.json`), API_PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { output += chunk })
  children.push(child)
  const baseUrl = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} server exited early (${child.exitCode}): ${output}`)
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return { baseUrl, outboxDir, dbPath, output: () => output }
    } catch { /* not listening yet */ }
    await wait(100)
  }
  throw new Error(`${name} server did not start in time: ${output}`)
}

/** Each test uses its own pretend device (X-Forwarded-For), so per-device limits never leak between tests. */
let deviceCounter = 0
const newDevice = () => `10.20.${Math.floor(++deviceCounter / 250)}.${(deviceCounter % 250) + 1}`

async function api(baseUrl, path, { method = 'GET', body, headers = {}, device = '10.0.0.1', projectId } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'x-forwarded-for': device,
      ...(projectId ? { 'x-project-id': projectId } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: response.status, data, headers: response.headers }
}

const login = (baseUrl, username, password = DEMO_PASSWORD, device) => api(baseUrl, '/api/auth/login', { method: 'POST', body: { username, password }, device })

function outbox(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).sort().map((file) => {
    const raw = readFileSync(join(dir, file), 'utf8')
    const header = (name) => raw.match(new RegExp(`^${name}: (.*)$`, 'm'))?.[1] ?? ''
    return { file, to: header('To'), kind: header('Kind'), subject: header('Subject'), raw }
  })
}

const sixDigitCode = (raw) => raw.match(/^\s{4}(\d{6})\s*$/m)?.[1] ?? null
const accessCodeIn = (raw) => raw.match(/^\s{4}([A-Z0-9]{4}-[A-Z0-9]{4})\s*$/m)?.[1] ?? null

function latestMail(dir, to, kind) {
  return outbox(dir).filter((mail) => mail.to === to && mail.kind === kind).at(-1) ?? null
}

/** Change a row directly in a running server's database (to move a code or an access code into the past). */
function runSql(dbPath, sql, ...params) {
  const db = new DatabaseSync(dbPath)
  try { return db.prepare(sql).run(...params) } finally { db.close() }
}

// ---------- A tiny SMTP server that keeps every message it receives ----------

function decodeMimeText(raw) {
  const pieces = [raw]
  const boundary = raw.match(/boundary="?([^"\r\n;]+)"?/i)?.[1]
  if (boundary) pieces.push(...raw.split(`--${boundary}`))
  return pieces.map((piece) => {
    const [head, ...rest] = piece.split(/\r?\n\r?\n/)
    const body = rest.join('\n\n')
    if (/content-transfer-encoding:\s*base64/i.test(head)) return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
    if (/content-transfer-encoding:\s*quoted-printable/i.test(head)) {
      return body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    }
    return body
  }).join('\n')
}

async function startFakeSmtp() {
  const messages = []
  const server = createNetServer((socket) => {
    let buffer = ''
    let inData = false
    let current = { to: [], data: '' }
    socket.setEncoding('utf8')
    socket.write('220 fake-smtp ready\r\n')
    socket.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (inData) {
          if (line === '.') {
            inData = false
            messages.push({ to: current.to.join(','), raw: current.data, text: decodeMimeText(current.data) })
            current = { to: [], data: '' }
            socket.write('250 OK queued\r\n')
          } else current.data += `${line.startsWith('..') ? line.slice(1) : line}\r\n`
          continue
        }
        const command = line.toUpperCase()
        if (command.startsWith('EHLO')) socket.write('250-fake-smtp\r\n250 8BITMIME\r\n')
        else if (command.startsWith('HELO')) socket.write('250 fake-smtp\r\n')
        else if (command.startsWith('RCPT TO')) { current.to.push(line.match(/<([^>]+)>/)?.[1] ?? line); socket.write('250 OK\r\n') }
        else if (command === 'DATA') { inData = true; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n') }
        else if (command === 'QUIT') { socket.write('221 Bye\r\n'); socket.end() }
        else socket.write('250 OK\r\n')
      }
    })
    socket.on('error', () => { /* client went away */ })
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  return { port: server.address().port, messages, close: () => server.close() }
}

async function waitForMessage(smtp, predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = smtp.messages.find(predicate)
    if (found) return found
    await wait(50)
  }
  throw new Error(`No matching email arrived. Received: ${smtp.messages.map((message) => message.to).join(', ')}`)
}

let plain
let mail
let smtp

before(async () => {
  smtp = await startFakeSmtp()
  ;[plain, mail] = await Promise.all([
    startServer('no-email'),
    startServer('with-email', { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_SECURE: 'false', MAIL_FROM: 'SANTRA Test <safety@example.com>' }),
  ])
})

after(async () => {
  await Promise.all(children.map((child) => new Promise((resolveExit) => {
    if (child.exitCode !== null) { resolveExit(); return }
    child.once('exit', resolveExit)
    child.kill()
    setTimeout(resolveExit, 3000)
  })))
  smtp?.close()
  try { rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* files may still be locked on Windows */ }
})

async function adminSession(server) {
  const result = await login(server.baseUrl, 'admin', DEMO_PASSWORD, newDevice())
  assert.equal(result.status, 200, JSON.stringify(result.data))
  return result.data.token
}

async function userId(server, adminToken, username) {
  const users = await api(server.baseUrl, '/api/users', { headers: bearer(adminToken) })
  assert.equal(users.status, 200)
  const user = users.data.users.find((entry) => entry.username === username)
  assert.ok(user, `${username} exists`)
  return user.id
}

// ---------- Unit checks ----------

test('password, username and rate-limit helpers follow the sign-in rules', () => {
  assert.match(passwordProblem('short1'), /at least 8/)
  assert.match(passwordProblem('onlyletters'), /letters and numbers/)
  assert.match(passwordProblem('12345678'), /letters and numbers/)
  assert.equal(passwordProblem('Site2026x'), null)
  assert.equal(passwordProblem(DEMO_PASSWORD), null)
  assert.equal(suggestUsername('Meera.S@Gmail.com', () => false), 'meera.s')
  assert.equal(suggestUsername('meera@x.com', (name) => name === 'meera'), 'meera2')
  assert.equal(suggestUsername('Ravi Kumar', () => false), 'ravi.kumar')
  for (const char of '01ILO') assert.equal(ACCESS_CODE_ALPHABET.includes(char), false, `${char} is never used in access codes`)

  let clock = 0
  const limiter = createRateLimiter({ now: () => clock })
  for (let attempt = 1; attempt < 3; attempt += 1) assert.equal(limiter.fail('k', { limit: 3, windowMs: 1000, blockMs: 500 }).blocked, false)
  assert.equal(limiter.fail('k', { limit: 3, windowMs: 1000, blockMs: 500 }).blocked, true)
  assert.ok(limiter.blockedFor('k') > 0)
  clock = 501
  assert.equal(limiter.blockedFor('k'), 0)
  assert.equal(limiter.take('t', { limit: 1, windowMs: 1000 }).allowed, true)
  assert.equal(limiter.take('t', { limit: 1, windowMs: 1000 }).allowed, false)
})

// ---------- Sign in by email, emails on accounts, admin-only management ----------

test('accounts carry a unique email and people can sign in with it, in any letter case', async () => {
  const admin = await adminSession(plain)
  const officerId = await userId(plain, admin, 'safety.officer')
  const options = await api(plain.baseUrl, '/api/auth/options')
  assert.equal(options.status, 200)
  assert.equal(options.data.email.enabled, false)
  assert.equal(options.data.password.minLength, 8)
  assert.ok(typeof options.data.siteName === 'string' && options.data.siteName.length > 0, 'the sign-in page gets a name for the site')

  const set = await api(plain.baseUrl, `/api/users/${officerId}`, { method: 'PATCH', headers: bearer(admin), body: { email: '  Meera.S@Example.COM ' } })
  assert.equal(set.status, 200)
  assert.equal(set.data.user.email, 'meera.s@example.com')

  const byEmail = await login(plain.baseUrl, 'MEERA.S@example.com', DEMO_PASSWORD, newDevice())
  assert.equal(byEmail.status, 200)
  assert.equal(byEmail.data.user.username, 'safety.officer')
  assert.equal(byEmail.data.user.email, 'meera.s@example.com')
  assert.equal(byEmail.data.user.tourCompletedAt, null)

  const wrong = await login(plain.baseUrl, 'meera.s@example.com', 'Wrong-pass1', newDevice())
  assert.equal(wrong.status, 401)
  assert.match(wrong.data.error, /not right/)
  const nobody = await login(plain.baseUrl, 'nobody@example.com', 'Wrong-pass1', newDevice())
  assert.equal(nobody.status, 401)
  assert.equal(nobody.data.error, wrong.data.error, 'an unknown email gets the same answer as a wrong password')

  const managerId = await userId(plain, admin, 'safety.manager')
  const duplicate = await api(plain.baseUrl, `/api/users/${managerId}`, { method: 'PATCH', headers: bearer(admin), body: { email: 'meera.s@EXAMPLE.com' } })
  assert.equal(duplicate.status, 409)
  const invalid = await api(plain.baseUrl, `/api/users/${managerId}`, { method: 'PATCH', headers: bearer(admin), body: { email: 'not-an-email' } })
  assert.equal(invalid.status, 400)
  const created = await api(plain.baseUrl, '/api/users', {
    method: 'POST', headers: bearer(admin),
    body: { username: 'store.keeper', displayName: 'Naveen P.', role: 'procurement_manager', password: 'Stores2026', email: 'naveen@example.com', projectIds: ['PR-2026-001'] },
  })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  assert.equal(created.data.user.email, 'naveen@example.com')
  const createdDuplicate = await api(plain.baseUrl, '/api/users', {
    method: 'POST', headers: bearer(admin),
    body: { username: 'store.keeper2', displayName: 'Copy', role: 'procurement_manager', password: 'Stores2026', email: 'NAVEEN@example.com', projectIds: ['PR-2026-001'] },
  })
  assert.equal(createdDuplicate.status, 409)
  const weak = await api(plain.baseUrl, '/api/users', {
    method: 'POST', headers: bearer(admin),
    body: { username: 'weak.pass', displayName: 'Weak', role: 'worker', password: 'onlyletters', projectIds: ['PR-2026-001'] },
  })
  assert.equal(weak.status, 400)
  assert.match(weak.data.error, /letters and numbers/)
  const cleared = await api(plain.baseUrl, `/api/users/${created.data.user.id}`, { method: 'PATCH', headers: bearer(admin), body: { email: '' } })
  assert.equal(cleared.status, 200)
  assert.equal(cleared.data.user.email, '')
})

test('only the organization admin manages users and access codes', async () => {
  const admin = await adminSession(plain)
  const projectAdmin = await api(plain.baseUrl, '/api/users', {
    method: 'POST', headers: bearer(admin),
    body: { username: 'project.admin', displayName: 'Project Admin', role: 'project_admin', password: 'Project2026', projectIds: ['PR-2026-001'] },
  })
  assert.equal(projectAdmin.status, 201)
  for (const [username, password] of [['project.admin', 'Project2026'], ['safety.manager', DEMO_PASSWORD], ['contractor', DEMO_PASSWORD]]) {
    const session = await login(plain.baseUrl, username, password, newDevice())
    assert.equal(session.status, 200)
    const token = session.data.token
    const context = await api(plain.baseUrl, '/api/context', { headers: bearer(token) })
    assert.equal(context.data.canManageUsers, false, `${username} cannot manage users`)
    assert.equal((await api(plain.baseUrl, '/api/users', { headers: bearer(token) })).status, 403)
    assert.equal((await api(plain.baseUrl, `/api/users/${session.data.user.id}`, { method: 'PATCH', headers: bearer(token), body: { password: 'Taken2026x' } })).status, 403)
    assert.equal((await api(plain.baseUrl, '/api/access-codes', { headers: bearer(token) })).status, 403)
    const create = await api(plain.baseUrl, '/api/access-codes', { method: 'POST', headers: bearer(token), body: { name: 'Sneaky', accessType: 'staff', projectIds: '*' } })
    assert.equal(create.status, 403)
  }
  const adminContext = await api(plain.baseUrl, '/api/context', { headers: bearer(admin) })
  assert.equal(adminContext.data.canManageUsers, true)
  assert.equal((await api(plain.baseUrl, '/api/access-codes', { headers: bearer(admin) })).status, 200)
  const anonymous = await api(plain.baseUrl, '/api/access-codes')
  assert.equal(anonymous.status, 401)
})

test('repeated wrong passwords pause sign-in for that account for a short time', async () => {
  const device = newDevice()
  let last
  for (let attempt = 1; attempt <= 5; attempt += 1) last = await login(plain.baseUrl, 'quality.manager', `Wrong-${attempt}x`, device)
  assert.equal(last.status, 429)
  assert.match(last.data.error, /paused for 5 minutes/)
  const right = await login(plain.baseUrl, 'quality.manager', DEMO_PASSWORD, device)
  assert.equal(right.status, 429, 'the right password waits too while the account is paused')
  const otherDevice = await login(plain.baseUrl, 'quality.manager', DEMO_PASSWORD, newDevice())
  assert.equal(otherDevice.status, 429, 'the pause follows the account, not the device')
  const someoneElse = await login(plain.baseUrl, 'engineering.manager', DEMO_PASSWORD, device)
  assert.equal(someoneElse.status, 200, 'other accounts on the same device still sign in')
  const audit = await api(plain.baseUrl, '/api/audit', { headers: bearer(await adminSession(plain)), projectId: 'PR-2026-001' })
  assert.ok(audit.data.events.some((event) => event.action === 'login_failed'))
})

// ---------- Forgot password ----------

test('forgot password emails a single-use code; the reset signs in and signs out other sessions', async () => {
  const admin = await adminSession(plain)
  const hrId = await userId(plain, admin, 'hr.manager')
  await api(plain.baseUrl, `/api/users/${hrId}`, { method: 'PATCH', headers: bearer(admin), body: { email: 'kavya@example.com' } })
  const oldSession = await login(plain.baseUrl, 'hr.manager', DEMO_PASSWORD, newDevice())
  assert.equal(oldSession.status, 200)
  const device = newDevice()

  const before = outbox(plain.outboxDir).length
  const asked = await api(plain.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier: 'KAVYA@example.com' }, device })
  assert.equal(asked.status, 200)
  assert.match(asked.data.message, /If we found your account/)
  assert.equal(asked.data.emailEnabled, false)
  const email = latestMail(plain.outboxDir, 'kavya@example.com', 'reset-code')
  assert.ok(email, 'the code is saved in the outbox when email is not set up')
  const code = sixDigitCode(email.raw)
  assert.match(code, /^\d{6}$/)
  assert.equal(outbox(plain.outboxDir).length, before + 1)

  for (const identifier of ['nobody@example.com', 'contractor']) {
    const unknown = await api(plain.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier }, device })
    assert.equal(unknown.status, 200)
    assert.equal(unknown.data.message, asked.data.message, 'the answer never says whether the account exists')
  }
  assert.equal(outbox(plain.outboxDir).length, before + 1, 'no email for an unknown account or an account without email')
  const again = await api(plain.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier: 'hr.manager' }, device })
  assert.equal(again.status, 200)
  assert.equal(outbox(plain.outboxDir).length, before + 1, 'a second code is not sent within a minute')

  const wrongCode = code === '000000' ? '111111' : '000000'
  const wrong = await api(plain.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'hr.manager', code: wrongCode, password: 'NewPass2026' }, device })
  assert.equal(wrong.status, 400)
  assert.equal(wrong.data.code, 'BAD_EMAIL_CODE')
  const weak = await api(plain.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'hr.manager', code, password: 'weakpass' }, device })
  assert.equal(weak.status, 400)
  assert.equal(weak.data.code, 'WEAK_PASSWORD')

  const reset = await api(plain.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'kavya@example.com', code, password: 'NewPass2026' }, device })
  assert.equal(reset.status, 200, JSON.stringify(reset.data))
  assert.ok(reset.data.token.length >= 32)
  assert.equal(reset.data.user.username, 'hr.manager')
  assert.match(reset.headers.get('set-cookie') ?? '', /sentrava_session=/)
  assert.equal((await api(plain.baseUrl, '/api/context', { headers: bearer(oldSession.data.token) })).status, 401, 'other sessions are signed out')
  assert.equal((await api(plain.baseUrl, '/api/context', { headers: bearer(reset.data.token) })).status, 200)
  assert.equal((await login(plain.baseUrl, 'hr.manager', DEMO_PASSWORD, newDevice())).status, 401)
  assert.equal((await login(plain.baseUrl, 'hr.manager', 'NewPass2026', newDevice())).status, 200)
  const reused = await api(plain.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'hr.manager', code, password: 'Another2026' }, device })
  assert.equal(reused.status, 400, 'a code works only once')
  assert.ok(latestMail(plain.outboxDir, 'kavya@example.com', 'password-changed'), 'the person is told their password changed')
})

test('reset codes stop working after 10 minutes or after 5 wrong tries', async () => {
  const admin = await adminSession(plain)
  const managerId = await userId(plain, admin, 'engineering.manager')
  await api(plain.baseUrl, `/api/users/${managerId}`, { method: 'PATCH', headers: bearer(admin), body: { email: 'anand@example.com' } })

  const first = await api(plain.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier: 'anand@example.com' }, device: newDevice() })
  assert.equal(first.status, 200)
  const expiredCode = sixDigitCode(latestMail(plain.outboxDir, 'anand@example.com', 'reset-code').raw)
  runSql(plain.dbPath, "UPDATE email_codes SET expires_at = '2000-01-01T00:00:00.000Z' WHERE purpose = 'reset' AND user_id = ? AND used_at IS NULL", managerId)
  const expired = await api(plain.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'engineering.manager', code: expiredCode, password: 'Expired2026' }, device: newDevice() })
  assert.equal(expired.status, 400)
  assert.equal(expired.data.code, 'BAD_EMAIL_CODE')

  // A second account (the server sends one reset email a minute per account).
  const securityId = await userId(plain, admin, 'security.officer')
  await api(plain.baseUrl, `/api/users/${securityId}`, { method: 'PATCH', headers: bearer(admin), body: { email: 'senthil@example.com' } })
  assert.equal((await api(plain.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier: 'security.officer' }, device: newDevice() })).status, 200)
  const fresh = sixDigitCode(latestMail(plain.outboxDir, 'senthil@example.com', 'reset-code').raw)
  const device = newDevice()
  const wrongCode = fresh === '999999' ? '888888' : '999999'
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const result = await api(plain.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'senthil@example.com', code: wrongCode, password: 'Guess2026x' }, device })
    assert.equal(result.status, 400)
  }
  const tooLate = await api(plain.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'senthil@example.com', code: fresh, password: 'Right2026x' }, device })
  assert.equal(tooLate.status, 400, 'five wrong tries cancel the code')
  assert.equal((await login(plain.baseUrl, 'security.officer', DEMO_PASSWORD, newDevice())).status, 200, 'the password did not change')
})

test('sign-in protection limits requests per device for forgot password and access codes', async () => {
  const device = newDevice()
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const result = await api(plain.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier: `person${attempt}@example.com` }, device })
    assert.equal(result.status, 200)
  }
  const blocked = await api(plain.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier: 'person11@example.com' }, device })
  assert.equal(blocked.status, 429)
  assert.match(blocked.data.error, /Too many tries from this device/)
  assert.ok(Number(blocked.headers.get('retry-after')) > 0)

  const guesser = newDevice()
  let last
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    last = await api(plain.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code: `ZZZZ${String(attempt).padStart(4, '2').replace(/[01]/g, '2')}` }, device: guesser })
  }
  assert.equal(last.status, 429, 'ten wrong access codes from one device pause that device')
  const stillBlocked = await api(plain.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code: 'ABCD-EFGH' }, device: guesser })
  assert.equal(stillBlocked.status, 429)
})

// ---------- Site access codes without email ----------

async function createAccessCode(server, adminToken, body) {
  const result = await api(server.baseUrl, '/api/access-codes', { method: 'POST', headers: bearer(adminToken), body: { expiresInDays: 7, ...body } })
  assert.equal(result.status, 201, JSON.stringify(result.data))
  return result.data
}

test('an access code alone activates an account when email is not set up, and works only once', async () => {
  const admin = await adminSession(plain)
  const projects = (await api(plain.baseUrl, '/api/projects', { headers: bearer(admin) })).data.projects
  const site = projects.find((project) => project.id === 'PR-2026-001')
  const created = await createAccessCode(plain, admin, { name: 'Ravi Kumar', email: 'Ravi@Example.com', accessType: 'contractor', projectIds: ['PR-2026-001'], sendEmail: true })
  const code = created.code.code
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  assert.equal(created.code.status, 'waiting')
  assert.equal(created.code.email, 'ravi@example.com')
  assert.equal(created.code.accessLabel, 'Contractor')
  assert.equal(created.code.role, 'contractor')
  assert.equal(created.emailed, false)
  assert.match(created.emailError, /not set up/)
  const listed = await api(plain.baseUrl, '/api/access-codes', { headers: bearer(admin) })
  assert.ok(listed.data.codes.some((entry) => entry.id === created.code.id && entry.status === 'waiting'))
  assert.ok(listed.data.accessTypes.some((type) => type.id === 'security' && type.role === 'gate_operator'))
  assert.ok(listed.data.accessTypes.some((type) => type.id === 'store' && type.role === 'procurement_manager'))
  assert.equal(listed.data.accessTypes.some((type) => type.role === 'org_admin'), false, 'codes never hand out the admin role')
  assert.equal(listed.data.email.enabled, false)
  const emailAction = await api(plain.baseUrl, `/api/access-codes/${created.code.id}/email`, { method: 'POST', headers: bearer(admin), body: {} })
  assert.equal(emailAction.status, 409)

  const device = newDevice()
  const typed = code.replace('-', ' ').toLowerCase()
  const start = await api(plain.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code: typed }, device })
  assert.equal(start.status, 200, JSON.stringify(start.data))
  assert.equal(start.data.verification, 'none')
  assert.equal(start.data.accessLabel, 'Contractor')
  assert.deepEqual(start.data.projects, [site.name])
  assert.equal(start.data.suggestedUsername, 'ravi')
  assert.equal(start.data.emailHint, 'ra•••@example.com')
  const mismatch = await api(plain.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code, email: 'someone.else@example.com' }, device })
  assert.equal(mismatch.status, 400)

  const weak = await api(plain.baseUrl, '/api/auth/activate/complete', { method: 'POST', body: { code, username: 'ravi', password: 'weak' }, device })
  assert.equal(weak.status, 400)
  const taken = await api(plain.baseUrl, '/api/auth/activate/complete', { method: 'POST', body: { code, username: 'admin', password: 'Contract2026' }, device })
  assert.equal(taken.status, 409)
  const done = await api(plain.baseUrl, '/api/auth/activate/complete', { method: 'POST', body: { code, username: 'Ravi', password: 'Contract2026' }, device })
  assert.equal(done.status, 201, JSON.stringify(done.data))
  assert.equal(done.data.user.username, 'ravi')
  assert.equal(done.data.user.role, 'contractor')
  assert.equal(done.data.user.name, 'Ravi Kumar')
  assert.equal(done.data.user.email, 'ravi@example.com')
  assert.deepEqual(done.data.user.projectIds, ['PR-2026-001'])
  assert.ok(done.data.user.lastLoginAt, 'activating counts as the first sign-in')
  const context = await api(plain.baseUrl, '/api/context', { headers: bearer(done.data.token), projectId: 'PR-2026-001' })
  assert.equal(context.status, 200)
  assert.equal(context.data.role, 'contractor')
  assert.equal((await login(plain.baseUrl, 'ravi@example.com', 'Contract2026', newDevice())).status, 200)

  const reused = await api(plain.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code }, device: newDevice() })
  assert.equal(reused.status, 400)
  assert.equal(reused.data.code, 'ACCESS_CODE_USED')
  const reusedComplete = await api(plain.baseUrl, '/api/auth/activate/complete', { method: 'POST', body: { code, username: 'ravi.two', password: 'Contract2026' }, device: newDevice() })
  assert.equal(reusedComplete.status, 400)
  const after = await api(plain.baseUrl, '/api/access-codes', { headers: bearer(admin) })
  const usedEntry = after.data.codes.find((entry) => entry.id === created.code.id)
  assert.equal(usedEntry.status, 'used')
  assert.equal(usedEntry.usedByUsername, 'ravi')
})

test('revoked and expired access codes are refused with a plain reason', async () => {
  const admin = await adminSession(plain)
  const revokedCode = await createAccessCode(plain, admin, { name: 'Bala G.', accessType: 'security', projectIds: ['PR-2026-001'] })
  const revoke = await api(plain.baseUrl, `/api/access-codes/${revokedCode.code.id}/revoke`, { method: 'POST', headers: bearer(admin) })
  assert.equal(revoke.status, 200)
  assert.equal(revoke.data.code.status, 'revoked')
  assert.equal((await api(plain.baseUrl, `/api/access-codes/${revokedCode.code.id}/revoke`, { method: 'POST', headers: bearer(admin) })).status, 409)
  const refused = await api(plain.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code: revokedCode.code.code }, device: newDevice() })
  assert.equal(refused.status, 400)
  assert.equal(refused.data.code, 'ACCESS_CODE_REVOKED')
  assert.match(refused.data.error, /cancelled/)

  const expiredCode = await createAccessCode(plain, admin, { name: 'Imran K.', accessType: 'staff', projectIds: '*' })
  runSql(plain.dbPath, "UPDATE access_codes SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", expiredCode.code.id)
  const expired = await api(plain.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code: expiredCode.code.code }, device: newDevice() })
  assert.equal(expired.status, 400)
  assert.equal(expired.data.code, 'ACCESS_CODE_EXPIRED')
  const listed = await api(plain.baseUrl, '/api/access-codes', { headers: bearer(admin) })
  assert.equal(listed.data.codes.find((entry) => entry.id === expiredCode.code.id).status, 'expired')

  const bad = await api(plain.baseUrl, '/api/access-codes', { method: 'POST', headers: bearer(admin), body: { name: 'No Type', projectIds: '*' } })
  assert.equal(bad.status, 400)
  const noProjects = await api(plain.baseUrl, '/api/access-codes', { method: 'POST', headers: bearer(admin), body: { name: 'No Projects', accessType: 'staff' } })
  assert.equal(noProjects.status, 400)
  const tooLong = await api(plain.baseUrl, '/api/access-codes', { method: 'POST', headers: bearer(admin), body: { name: 'Long', accessType: 'staff', projectIds: '*', expiresInDays: 90 } })
  assert.equal(tooLong.status, 400)
})

test('the first-time guide is remembered on the account', async () => {
  const session = await login(plain.baseUrl, 'procurement.manager', DEMO_PASSWORD, newDevice())
  assert.equal(session.data.user.tourCompletedAt, null)
  const saved = await api(plain.baseUrl, '/api/me/tour', { method: 'POST', headers: bearer(session.data.token), body: { done: true } })
  assert.equal(saved.status, 200)
  assert.equal(saved.data.saved, true)
  assert.ok(saved.data.tourCompletedAt)
  const me = await api(plain.baseUrl, '/api/auth/me', { headers: bearer(session.data.token) })
  assert.ok(me.data.user.tourCompletedAt)
  const replay = await api(plain.baseUrl, '/api/me/tour', { method: 'POST', headers: bearer(session.data.token), body: { done: false } })
  assert.equal(replay.data.tourCompletedAt, null)
  assert.equal((await api(plain.baseUrl, '/api/me/tour', { method: 'POST', body: { done: true } })).status, 401)
})

// ---------- With email set up (a local test SMTP server) ----------

test('with email set up, access codes are emailed and activation confirms the email with a code', async () => {
  const options = await api(mail.baseUrl, '/api/auth/options')
  assert.equal(options.data.email.enabled, true)
  const admin = await adminSession(mail)
  const created = await createAccessCode(mail, admin, { name: 'Lakshmi N.', email: 'lakshmi@example.com', accessType: 'staff', projectIds: ['PR-2026-001', 'PR-2026-014'], sendEmail: true, appUrl: 'https://site.example.com' })
  assert.equal(created.emailed, true, JSON.stringify(created))
  const invite = await waitForMessage(smtp, (message) => message.to === 'lakshmi@example.com' && message.text.includes(created.code.code))
  assert.match(invite.text, /First time here\? Activate your account/)
  assert.match(invite.text, /https:\/\/site\.example\.com\/#activate=/)
  assert.equal(accessCodeIn(invite.text), created.code.code, 'the code sits on its own line, easy to read')
  assert.ok((await api(mail.baseUrl, '/api/access-codes', { headers: bearer(admin) })).data.codes.find((entry) => entry.id === created.code.id).lastEmailedAt)

  const device = newDevice()
  const code = created.code.code
  const noEmail = await api(mail.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code }, device })
  assert.equal(noEmail.status, 400, 'an email is needed when email is set up')
  const start = await api(mail.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code, email: 'Lakshmi@Example.com' }, device })
  assert.equal(start.status, 200, JSON.stringify(start.data))
  assert.equal(start.data.verification, 'email')
  assert.equal(start.data.sent, true)
  assert.equal(start.data.suggestedUsername, 'lakshmi')
  const check = await waitForMessage(smtp, (message) => message.to === 'lakshmi@example.com' && /Confirm your email/.test(message.text))
  const emailCode = sixDigitCode(check.text)
  assert.match(emailCode, /^\d{6}$/)
  const repeat = await api(mail.baseUrl, '/api/auth/activate/start', { method: 'POST', body: { code, email: 'lakshmi@example.com' }, device })
  assert.equal(repeat.status, 200)
  assert.equal(repeat.data.sent, false, 'a second code is not sent within a minute')

  const wrongCode = emailCode === '123123' ? '321321' : '123123'
  const wrong = await api(mail.baseUrl, '/api/auth/activate/verify', { method: 'POST', body: { code, email: 'lakshmi@example.com', verificationCode: wrongCode }, device })
  assert.equal(wrong.status, 400)
  const verified = await api(mail.baseUrl, '/api/auth/activate/verify', { method: 'POST', body: { code, email: 'lakshmi@example.com', verificationCode: emailCode }, device })
  assert.equal(verified.status, 200)
  const missingCode = await api(mail.baseUrl, '/api/auth/activate/complete', { method: 'POST', body: { code, email: 'lakshmi@example.com', username: 'lakshmi', password: 'Staff2026x' }, device })
  assert.equal(missingCode.status, 400)
  const done = await api(mail.baseUrl, '/api/auth/activate/complete', { method: 'POST', body: { code, email: 'lakshmi@example.com', verificationCode: emailCode, username: 'lakshmi', password: 'Staff2026x' }, device })
  assert.equal(done.status, 201, JSON.stringify(done.data))
  assert.equal(done.data.user.role, 'supervisor')
  assert.equal(done.data.user.email, 'lakshmi@example.com')
  assert.deepEqual(done.data.user.projectIds, ['PR-2026-001', 'PR-2026-014'])
  assert.equal((await login(mail.baseUrl, 'LAKSHMI@example.com', 'Staff2026x', newDevice())).status, 200)
  assert.equal(outbox(mail.outboxDir).length, 0, 'nothing lands in the outbox while email works')

  // Forgot password by email, delivered through SMTP.
  const asked = await api(mail.baseUrl, '/api/auth/password/forgot', { method: 'POST', body: { identifier: 'lakshmi' }, device: newDevice() })
  assert.equal(asked.status, 200)
  assert.equal(asked.data.emailEnabled, true)
  const resetMail = await waitForMessage(smtp, (message) => message.to === 'lakshmi@example.com' && /Reset your SANTRA password|reset your password/i.test(message.text))
  const resetCode = sixDigitCode(resetMail.text)
  const reset = await api(mail.baseUrl, '/api/auth/password/reset', { method: 'POST', body: { identifier: 'lakshmi@example.com', code: resetCode, password: 'Fresh2026x' }, device: newDevice() })
  assert.equal(reset.status, 200)
  assert.equal((await login(mail.baseUrl, 'lakshmi', 'Fresh2026x', newDevice())).status, 200)
})
