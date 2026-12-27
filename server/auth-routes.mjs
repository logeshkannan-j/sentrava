import { canManageUsers, publicUser } from './access.mjs'
import { EMAIL_CODE_TTL_MINUTES } from './account-store.mjs'
import { accessCodeEmail, activationCodeEmail, passwordChangedEmail, resetCodeEmail } from './auth-emails.mjs'
import {
  PASSWORD_MIN_LENGTH, PASSWORD_RULE_TEXT, USERNAME_PATTERN, USERNAME_RULE_TEXT, accessTypeCatalog, accessTypeFor, isValidEmail,
  maskEmail, normalizeAccessCode, normalizeEmail, passwordProblem, suggestUsername,
} from './auth-policy.mjs'
import { roleDefinition } from './identity.mjs'
import { createRateLimiter, waitInWords } from './rate-limit.mjs'

const MINUTE = 60_000
/** Sign-in protection. Numbers are per person (account or typed name) or per device (IP address). */
export const AUTH_LIMITS = {
  loginAccount: { limit: 5, windowMs: 15 * MINUTE, blockMs: 5 * MINUTE },
  loginDevice: { limit: 30, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE },
  forgotDevice: { limit: 10, windowMs: 15 * MINUTE },
  forgotAccount: { limit: 3, windowMs: 15 * MINUTE },
  forgotPause: { limit: 1, windowMs: MINUTE },
  wrongEmailCodes: { limit: 20, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE },
  wrongAccessCodes: { limit: 10, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE },
  activationEmails: { limit: 5, windowMs: 60 * MINUTE },
  activationPause: { limit: 1, windowMs: MINUTE },
}

const text = (value, max = 200) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra })

const DEFAULT_ORG_NAME = 'SANTRA Infra Projects'
const WRONG_SIGN_IN = 'That username, email or password is not right. Check them and try again.'
const WRONG_EMAIL_CODE = 'That code is not right, or it has expired. Check the newest email, or ask for a new code.'
const ACCESS_CODE_PROBLEMS = {
  missing: 'We could not find that access code. Check it and try again. It has 8 letters and numbers, like ABCD-EFGH.',
  used: 'This access code has already been used. If that was not you, tell your site administrator.',
  expired: 'This access code has expired. Ask your site administrator for a new one.',
  revoked: 'This access code was cancelled. Ask your site administrator for a new one.',
}

/**
 * Public sign-in routes (sign in, forgot password, activate an account) and the signed-in routes for
 * site access codes and the first-time guide. Mounted from server/index.mjs.
 */
export function createAuthRoutes({ store, mailer, send, readJson, sessionCookie, isHttpsRequest, sessionTtlHours, authRequired, trustProxy = false }) {
  const limiter = createRateLimiter()

  function deviceOf(request) {
    if (trustProxy) {
      const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
      if (forwarded) return forwarded.slice(0, 80)
    }
    return request.socket?.remoteAddress ?? 'unknown'
  }

  function signIn(request, response, user, status = 200) {
    const session = store.createSession(user.id, sessionTtlHours)
    const signedIn = store.markSignedIn(user.id) ?? user
    send(response, status, { user: publicUser(signedIn), token: session.token, expiresAt: session.expiresAt, authRequired }, {
      'set-cookie': sessionCookie(session.token, Math.round(sessionTtlHours * 3600), isHttpsRequest(request)),
    })
  }

  function tooMany(response, ms, who = 'device') {
    const wait = waitInWords(ms)
    send(response, 429, {
      error: who === 'account'
        ? `Too many wrong tries. Sign-in is paused for ${wait}. You can wait, or use "Forgot password?".`
        : `Too many tries from this device. Please wait ${wait} and try again.`,
      code: 'TOO_MANY_TRIES', retryAfterSeconds: Math.ceil(ms / 1000),
    }, { 'retry-after': String(Math.ceil(ms / 1000)) })
  }

  /**
   * Mail in the background when SMTP is on, so the answer time never hints whether an account exists.
   * The outbox (no SMTP) is written before answering. `mailer.send` never throws.
   */
  function deliver(message, to) {
    const sending = mailer.send({ ...message, to })
    return mailer.enabled ? Promise.resolve() : sending
  }

  function projectNamesFor(projectIds) {
    const projects = store.listProjects()
    if (projectIds === '*') return []
    return projectIds.map((id) => projects.find((project) => project.id === id)?.name ?? id)
  }

  /**
   * The name the sign-in page shows before anyone has signed in: the project when the site runs one project,
   * otherwise the organization. It is the same name the public card check already shows on a scanned card.
   */
  function siteName() {
    const projects = store.listProjects()
    if (projects.length === 1 && projects[0].name) return projects[0].name
    const orgName = store.getSettings().orgName
    return typeof orgName === 'string' && orgName.trim() ? orgName.trim() : DEFAULT_ORG_NAME
  }

  /** The projects an access code still grants: removed projects drop out. */
  function liveProjectsFor(accessCode) {
    if (accessCode.projectIds === '*') return '*'
    const known = new Set(store.listProjects().map((project) => project.id))
    return accessCode.projectIds.filter((id) => known.has(id))
  }

  function appUrlFrom(request, body) {
    const given = text(body?.appUrl, 300).replace(/\/+$/, '')
    if (/^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(given)) return given
    const hostHeader = String(request.headers.host ?? '').trim()
    if (!/^[a-z0-9.\-:[\]]+$/i.test(hostHeader)) return ''
    return `${isHttpsRequest(request) ? 'https' : 'http'}://${hostHeader}`
  }

  /** Look up a typed access code and say plainly why it cannot be used. */
  function usableAccessCode(rawCode, request) {
    const device = `activate-device:${deviceOf(request)}`
    const accessCode = store.findAccessCode(rawCode)
    const problem = !accessCode ? 'missing' : accessCode.status === 'waiting' ? null : accessCode.status
    if (problem) {
      const result = limiter.fail(device, AUTH_LIMITS.wrongAccessCodes)
      if (result.blocked) throw fail(429, `Too many tries from this device. Please wait ${waitInWords(result.retryAfterMs)} and try again.`, { code: 'TOO_MANY_TRIES' })
      throw fail(400, ACCESS_CODE_PROBLEMS[problem], { code: `ACCESS_CODE_${problem.toUpperCase()}` })
    }
    return accessCode
  }

  /** The email a person activates with: checked against the access code and other accounts. */
  function activationEmail(accessCode, body) {
    let email = normalizeEmail(body.email)
    if (email && !isValidEmail(email)) throw fail(400, 'Enter a valid email address, like name@example.com.')
    if (mailer.enabled && !email) throw fail(400, 'Enter your email address. We will send a code to it.')
    if (accessCode.email && email && email !== accessCode.email) {
      throw fail(400, 'This email does not match the one your administrator added for this code. Use that email, or ask them to fix it.')
    }
    if (!email && accessCode.email) email = accessCode.email
    if (email && store.findUserByEmail(email)) throw fail(409, 'An account already uses this email. Sign in instead, or use "Forgot password?".')
    return email
  }

  function activationSummary(accessCode, email) {
    const projectIds = liveProjectsFor(accessCode)
    if (projectIds !== '*' && projectIds.length === 0) throw fail(400, 'The project on this access code no longer exists. Ask your site administrator for a new code.')
    return {
      name: accessCode.name,
      accessLabel: accessCode.accessLabel,
      roleLabel: roleDefinition(accessCode.role).label,
      projects: projectIds === '*' ? ['All projects'] : projectNamesFor(projectIds),
      expiresAt: accessCode.expiresAt,
      suggestedUsername: suggestUsername(email || accessCode.name, (name) => Boolean(store.getUserByUsername(name))),
    }
  }

  async function handlePublic(request, response, url) {
    const path = url.pathname
    if (!path.startsWith('/api/auth/')) return false

    if (request.method === 'GET' && path === '/api/auth/options') {
      send(response, 200, {
        siteName: siteName(),
        email: { enabled: mailer.enabled },
        password: { minLength: PASSWORD_MIN_LENGTH, rule: PASSWORD_RULE_TEXT },
        codeMinutes: EMAIL_CODE_TTL_MINUTES,
      })
      return true
    }

    if (request.method === 'POST' && path === '/api/auth/login') {
      const body = await readJson(request)
      const identifier = text(body.username ?? body.identifier, 160)
      const password = typeof body.password === 'string' ? body.password : ''
      if (!identifier || !password) { send(response, 400, { error: 'Enter your username or email, and your password.' }); return true }
      const device = `login-device:${deviceOf(request)}`
      const deviceWait = limiter.blockedFor(device)
      if (deviceWait) { tooMany(response, deviceWait); return true }
      const account = store.findSignInAccount(identifier)
      const person = `login-person:${account?.id ?? identifier.toLowerCase()}`
      const personWait = limiter.blockedFor(person)
      if (personWait) { tooMany(response, personWait, 'account'); return true }

      const result = store.verifySignIn(identifier, password)
      if (result.status === 'ok') {
        limiter.clear(person)
        const user = result.user
        store.logActivity({ actorId: user.username, actorRole: user.role, action: 'login', entityType: 'auth', entityId: user.id, detail: `${user.displayName} signed in as ${roleDefinition(user.role).label}${identifier.includes('@') ? ' (with email)' : ''}` })
        signIn(request, response, user)
        return true
      }
      store.logActivity({ actorId: identifier.slice(0, 60), actorRole: 'unauthenticated', action: 'login_failed', entityType: 'auth', entityId: result.userId ?? '', detail: result.status === 'inactive' ? 'Account is switched off.' : 'Invalid username, email or password.' })
      limiter.fail(device, AUTH_LIMITS.loginDevice)
      const counted = limiter.fail(person, AUTH_LIMITS.loginAccount)
      if (counted.blocked) { tooMany(response, counted.retryAfterMs, 'account'); return true }
      if (result.status === 'inactive') {
        send(response, 401, { error: 'This account is switched off. Ask your site administrator to turn it back on.', code: 'ACCOUNT_INACTIVE' })
        return true
      }
      const hint = counted.remaining <= 2 ? ` ${counted.remaining} more ${counted.remaining === 1 ? 'try' : 'tries'} before a short pause.` : ''
      send(response, 401, { error: `${WRONG_SIGN_IN}${hint}`, code: 'WRONG_SIGN_IN', triesLeft: counted.remaining })
      return true
    }

    if (request.method === 'POST' && path === '/api/auth/password/forgot') {
      const body = await readJson(request)
      const identifier = text(body.identifier ?? body.email ?? body.username, 160)
      if (!identifier) { send(response, 400, { error: 'Enter your email or username.' }); return true }
      const allowance = limiter.take(`forgot-device:${deviceOf(request)}`, AUTH_LIMITS.forgotDevice)
      if (!allowance.allowed) { tooMany(response, allowance.retryAfterMs); return true }
      const answer = {
        ok: true, emailEnabled: mailer.enabled, codeMinutes: EMAIL_CODE_TTL_MINUTES,
        message: `If we found your account, we have sent a 6-digit code to its email. The code works for ${EMAIL_CODE_TTL_MINUTES} minutes.`,
      }
      const user = store.findSignInAccount(identifier, { activeOnly: true })
      const allowed = user?.email
        && limiter.take(`forgot-person:${user.id}`, AUTH_LIMITS.forgotAccount).allowed
        && limiter.take(`forgot-pause:${user.id}`, AUTH_LIMITS.forgotPause).allowed
      if (allowed) {
        const { code } = store.createResetCode(user.id, user.email)
        await deliver(resetCodeEmail({ name: user.displayName, code, minutes: EMAIL_CODE_TTL_MINUTES }), user.email)
        store.logActivity({ actorId: user.username, actorRole: user.role, action: 'password_reset_requested', entityType: 'auth', entityId: user.id, detail: `${user.displayName} asked for a password reset code` })
      }
      send(response, 200, answer)
      return true
    }

    if (request.method === 'POST' && path === '/api/auth/password/reset') {
      const body = await readJson(request)
      const identifier = text(body.identifier ?? body.email ?? body.username, 160)
      const code = text(body.code, 20).replace(/\s+/g, '')
      const password = typeof body.password === 'string' ? body.password : ''
      if (!identifier) { send(response, 400, { error: 'Enter your email or username.' }); return true }
      if (!/^\d{6}$/.test(code)) { send(response, 400, { error: 'Enter the 6-digit code from the email.' }); return true }
      const problem = passwordProblem(password)
      if (problem) { send(response, 400, { error: problem, code: 'WEAK_PASSWORD' }); return true }
      const device = `code-device:${deviceOf(request)}`
      const wait = limiter.blockedFor(device)
      if (wait) { tooMany(response, wait); return true }
      const user = store.findSignInAccount(identifier, { activeOnly: true })
      const updated = user ? store.resetPasswordWithCode(user.id, code, password) : null
      if (!updated) {
        const counted = limiter.fail(device, AUTH_LIMITS.wrongEmailCodes)
        if (counted.blocked) { tooMany(response, counted.retryAfterMs); return true }
        send(response, 400, { error: WRONG_EMAIL_CODE, code: 'BAD_EMAIL_CODE' })
        return true
      }
      limiter.clear(`login-person:${updated.id}`)
      store.logActivity({ actorId: updated.username, actorRole: updated.role, action: 'password_reset', entityType: 'auth', entityId: updated.id, detail: `${updated.displayName} reset their password with an email code; other sessions were signed out` })
      if (updated.email) void deliver(passwordChangedEmail({ name: updated.displayName, username: updated.username }), updated.email)
      signIn(request, response, updated)
      return true
    }

    if (request.method === 'POST' && path === '/api/auth/activate/start') {
      const body = await readJson(request)
      if (!normalizeAccessCode(body.code)) { send(response, 400, { error: 'Enter the access code your site administrator gave you.' }); return true }
      const wait = limiter.blockedFor(`activate-device:${deviceOf(request)}`)
      if (wait) { tooMany(response, wait); return true }
      const accessCode = usableAccessCode(body.code, request)
      const email = activationEmail(accessCode, body)
      const summary = activationSummary(accessCode, email)
      if (!mailer.enabled) {
        // An email the person did not type comes from the access code: show it only in part.
        const typed = normalizeEmail(body.email)
        send(response, 200, { verification: 'none', emailHint: typed || (email ? maskEmail(email) : ''), ...summary })
        return true
      }
      const fresh = limiter.take(`activate-pause:${accessCode.id}:${email}`, AUTH_LIMITS.activationPause).allowed
      if (fresh) {
        if (!limiter.take(`activate-mail:${accessCode.id}`, AUTH_LIMITS.activationEmails).allowed) {
          send(response, 429, { error: 'We have sent several codes for this access code already. Please wait an hour, or ask your site administrator.', code: 'TOO_MANY_TRIES' })
          return true
        }
        const { code } = store.createActivationCode(accessCode.id, email)
        const sent = await mailer.send({ ...activationCodeEmail({ name: accessCode.name, code, minutes: EMAIL_CODE_TTL_MINUTES }), to: email })
        if (!sent.delivered) {
          send(response, 503, { error: 'We could not send the email just now. Please try again in a minute, or ask your site administrator.', code: 'EMAIL_FAILED' })
          return true
        }
      }
      send(response, 200, { verification: 'email', emailHint: email, sent: fresh, codeMinutes: EMAIL_CODE_TTL_MINUTES, ...summary })
      return true
    }

    if (request.method === 'POST' && (path === '/api/auth/activate/verify' || path === '/api/auth/activate/complete')) {
      const body = await readJson(request)
      const device = `code-device:${deviceOf(request)}`
      const wait = limiter.blockedFor(device) || limiter.blockedFor(`activate-device:${deviceOf(request)}`)
      if (wait) { tooMany(response, wait); return true }
      const accessCode = usableAccessCode(body.code, request)
      const email = activationEmail(accessCode, body)
      const verificationCode = mailer.enabled ? text(body.verificationCode, 20).replace(/\s+/g, '') : null
      const wrongCode = () => {
        const counted = limiter.fail(device, AUTH_LIMITS.wrongEmailCodes)
        if (counted.blocked) { tooMany(response, counted.retryAfterMs); return true }
        send(response, 400, { error: WRONG_EMAIL_CODE, code: 'BAD_EMAIL_CODE' })
        return true
      }
      if (mailer.enabled && !/^\d{6}$/.test(verificationCode)) { send(response, 400, { error: 'Enter the 6-digit code from the email.', code: 'BAD_EMAIL_CODE' }); return true }
      if (path === '/api/auth/activate/verify') {
        if (mailer.enabled && store.checkActivationCode(accessCode.id, email, verificationCode) !== 'ok') return wrongCode()
        send(response, 200, { ok: true })
        return true
      }

      const username = text(body.username, 60).toLowerCase()
      if (!USERNAME_PATTERN.test(username)) { send(response, 400, { error: `That username will not work. ${USERNAME_RULE_TEXT}`, code: 'BAD_USERNAME' }); return true }
      if (store.getUserByUsername(username)) { send(response, 409, { error: 'That username is taken. Try another one.', code: 'USERNAME_TAKEN' }); return true }
      const problem = passwordProblem(typeof body.password === 'string' ? body.password : '')
      if (problem) { send(response, 400, { error: problem, code: 'WEAK_PASSWORD' }); return true }
      const projectIds = liveProjectsFor(accessCode)
      if (projectIds !== '*' && projectIds.length === 0) { send(response, 400, { error: 'The project on this access code no longer exists. Ask your site administrator for a new code.' }); return true }
      let user
      try {
        user = store.activateAccount({ accessCodeId: accessCode.id, email, verificationCode, username, password: body.password, displayName: accessCode.name, projectIds })
      } catch (error) {
        if (error.code === 'BAD_EMAIL_CODE') return wrongCode()
        throw error
      }
      store.logActivity({ actorId: user.username, actorRole: user.role, action: 'account_activated', entityType: 'auth', entityId: user.id, detail: `${user.displayName} activated an account as ${accessCode.accessLabel}${email ? (mailer.enabled ? ' (email confirmed)' : ' (email not confirmed: email is not set up)') : ''}` })
      store.logActivity({ actorId: user.username, actorRole: user.role, action: 'access_code_used', entityType: 'user', entityId: accessCode.id, detail: `Access code ${accessCode.code} used by ${user.username}` })
      signIn(request, response, user, 201)
      return true
    }
    return false
  }

  // ---------- Signed-in routes ----------

  function normalizeProjects(value, projects) {
    if (value === undefined || value === null || value === '') throw fail(400, 'Choose the project or projects this person may see.')
    if (value === '*') return '*'
    const known = projects.map((project) => project.id)
    const list = Array.isArray(value) ? value.map(String) : String(value).split(',').map((item) => item.trim()).filter(Boolean)
    if (list.includes('*')) return '*'
    const cleaned = [...new Set(list)]
    if (!cleaned.length) throw fail(400, 'Choose the project or projects this person may see.')
    const unknown = cleaned.filter((id) => !known.includes(id))
    if (unknown.length) throw fail(400, `Unknown project: ${unknown.join(', ')}.`)
    return cleaned
  }

  async function emailAccessCode(request, accessCode, context, body) {
    const appUrl = appUrlFrom(request, body)
    const expiresOn = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(accessCode.expiresAt))
    const projectIds = liveProjectsFor(accessCode)
    const message = accessCodeEmail({
      name: accessCode.name, code: accessCode.code, accessLabel: accessCode.accessLabel,
      projectNames: projectIds === '*' ? [] : projectNamesFor(projectIds), expiresOn, appUrl, invitedBy: context.name,
    })
    const sent = await mailer.send({ ...message, to: accessCode.email })
    if (sent.delivered) {
      store.markAccessCodeEmailed(accessCode.id)
      store.logActivity({ actorId: context.actorId, actorRole: context.role, action: 'access_code_emailed', entityType: 'user', entityId: accessCode.id, detail: `Access code for ${accessCode.name} emailed to ${maskEmail(accessCode.email)}` })
    }
    return sent
  }

  async function handleSignedIn(request, response, url, context, sessionUser) {
    const path = url.pathname

    if (request.method === 'POST' && path === '/api/me/tour') {
      const body = await readJson(request, { optional: true })
      if (!sessionUser) { send(response, 200, { saved: false, tourCompletedAt: null }); return true }
      const user = store.setTourCompleted(sessionUser.id, body.done !== false)
      send(response, 200, { saved: true, tourCompletedAt: user?.tourCompletedAt ?? null })
      return true
    }

    if (!path.startsWith('/api/access-codes')) return false
    if (!canManageUsers(context.role)) { send(response, 403, { error: 'Only the organization admin can manage access codes.' }); return true }

    if (request.method === 'GET' && path === '/api/access-codes') {
      send(response, 200, { codes: store.listAccessCodes(), accessTypes: accessTypeCatalog(), email: mailer.status() })
      return true
    }

    if (request.method === 'POST' && path === '/api/access-codes') {
      const body = await readJson(request)
      const name = text(body.name, 200)
      if (name.length < 2 || name.length > 120) { send(response, 400, { error: 'Enter the person’s name (2–120 characters).' }); return true }
      const email = normalizeEmail(body.email)
      if (email && !isValidEmail(email)) { send(response, 400, { error: 'Enter a valid email address, like name@example.com.' }); return true }
      if (email && store.findUserByEmail(email)) { send(response, 409, { error: 'Someone already has an account with this email.' }); return true }
      const type = accessTypeFor(text(body.accessType, 40))
      if (!type) { send(response, 400, { error: 'Choose what this person will do on site (access type).' }); return true }
      const projectIds = normalizeProjects(body.projectIds, store.listProjects())
      const days = body.expiresInDays === undefined ? 7 : Number(body.expiresInDays)
      if (!Number.isInteger(days) || days < 1 || days > 30) { send(response, 400, { error: 'The code can last from 1 to 30 days.' }); return true }
      const role = roleDefinition(type.role)
      const accessCode = store.createAccessCode({
        name, email, accessType: type.id, role: type.role, department: role.department, projectIds,
        expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(), createdBy: context.actorId, createdByName: context.name ?? context.actorId,
      })
      store.logActivity({ actorId: context.actorId, actorRole: context.role, action: 'access_code_created', entityType: 'user', entityId: accessCode.id, detail: `Access code for ${name} · ${type.label} · expires in ${days} day${days === 1 ? '' : 's'}` })
      let emailed = false
      let emailError = null
      if (body.sendEmail && email) {
        if (!mailer.enabled) emailError = 'Email is not set up on this site, so the code was not emailed. Share it by phone or WhatsApp.'
        else {
          const sent = await emailAccessCode(request, accessCode, context, body)
          emailed = sent.delivered
          if (!sent.delivered) emailError = 'The code is ready, but the email could not be sent. Try "Email code" again, or share it by phone.'
        }
      }
      send(response, 201, { code: store.getAccessCode(accessCode.id), emailed, emailError })
      return true
    }

    const match = path.match(/^\/api\/access-codes\/([^/]+)\/(revoke|email)$/)
    if (match && request.method === 'POST') {
      let id = match[1]
      try { id = decodeURIComponent(id) } catch { /* keep the raw id */ }
      const accessCode = store.getAccessCode(id)
      if (!accessCode) { send(response, 404, { error: 'Access code not found.' }); return true }
      if (accessCode.status !== 'waiting') { send(response, 409, { error: `This code is already ${accessCode.status}.` }); return true }
      if (match[2] === 'revoke') {
        const revoked = store.revokeAccessCode(id, context.actorId)
        store.logActivity({ actorId: context.actorId, actorRole: context.role, action: 'access_code_revoked', entityType: 'user', entityId: id, detail: `Access code for ${accessCode.name} cancelled` })
        send(response, 200, { code: revoked })
        return true
      }
      const body = await readJson(request, { optional: true })
      if (!accessCode.email) { send(response, 400, { error: 'This code has no email address. Share it by phone or WhatsApp instead.' }); return true }
      if (!mailer.enabled) { send(response, 409, { error: 'Email is not set up on this site. Share the code by phone or WhatsApp instead.' }); return true }
      const sent = await emailAccessCode(request, accessCode, context, body)
      if (!sent.delivered) { send(response, 502, { error: 'The email could not be sent just now. Try again in a minute, or share the code by phone.' }); return true }
      send(response, 200, { code: store.getAccessCode(id), emailed: true })
      return true
    }
    send(response, 404, { error: 'API route not found.' })
    return true
  }

  /** Email on an account, from a create or edit form. Throws a friendly 400 / 409 the main handler sends back. */
  function userEmailFromBody(body, { userId = null } = {}) {
    if (body.email === undefined) return undefined
    const email = normalizeEmail(body.email)
    if (!email) return ''
    if (!isValidEmail(email)) throw fail(400, 'Enter a valid email address, like name@example.com.')
    const owner = store.findUserByEmail(email)
    if (owner && owner.id !== userId) throw fail(409, 'Another account already uses this email address.')
    return email
  }

  return { handlePublic, handleSignedIn, userEmailFromBody, mailStatus: () => mailer.status() }
}
