// The sign-in page: a white page with one narrow column. The brand, the site's name in the app's "you are here"
// marker (the black tag with the yellow dot that the side menu puts on the current page), one heading, the fields
// for the step, one button and a few quiet links. Sign in, reset a password, set up an account and try a sample
// account are all that same column with a different heading and fields.
import {
  useCallback, useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode,
} from 'react'
import {
  ApiError, authLogin, completeActivation, getAuthOptions, getDemoAccounts, requestPasswordReset, resetPassword, startActivation, verifyActivationEmail,
} from '../lib/api'
import type { ActivationStartResponse, AuthOptions, DemoAccount, LoginResponse } from '../lib/types'
import { useNow } from '../lib/hooks'
import { cn } from '../lib/utils'
import { BrandLockup } from '../components/brand/Logo'
import { Button, SignMark } from '../components/ui/primitives'
import { InlineAlert } from '../components/ui/states'

type View = 'signin' | 'samples' | 'forgot' | 'reset' | 'activate' | 'activate-verify' | 'activate-account'

const RESEND_SECONDS = 60
const ACCESS_CODE_CHARS = /[^23456789ABCDEFGHJKMNPQRSTUVWXYZ]/g
/** Used until the server has sent its password rule (GET /api/auth/options). */
const DEFAULT_PASSWORD_LENGTH = 8
const DEFAULT_PASSWORD_RULE = 'Use at least 8 characters, with both letters and numbers.'
const SITE_NAME_KEY = 'sentrava.siteName'

/** Letters and numbers only, in capitals, shown as ABCD-EFGH while typing. */
function formatAccessCodeInput(value: string) {
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(ACCESS_CODE_CHARS, '').slice(0, 8)
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

function readActivationLink(): string | null {
  if (typeof window === 'undefined') return null
  const match = window.location.hash.match(/^#\/?activate(?:=([A-Za-z0-9-]*))?/)
  if (!match) return null
  return formatAccessCodeInput(decodeURIComponent(match[1] ?? ''))
}

/** What is wrong with a new password, and what to do about it; empty when it is fine. */
function passwordProblem(password: string, confirm: string, minLength: number): string {
  if (password.length < minLength) return `The password is too short. Use at least ${minLength} characters.`
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return 'The password needs both letters and numbers. Add the one that is missing.'
  if (password !== confirm) return 'The two passwords are not the same. Type the second one again.'
  return ''
}

/** What to tell the person when a request fails: what went wrong and what to do next. */
function failureText(caught: unknown): string {
  if (!(caught instanceof ApiError)) return (caught as Error).message
  // status 0 means the server could not be reached at all.
  if (caught.status === 0) return 'We could not reach SANTRA. Check your internet connection and try again.'
  const payload = caught.payload && typeof caught.payload === 'object' ? caught.payload as { code?: unknown; triesLeft?: unknown } : null
  if (payload?.code === 'WRONG_SIGN_IN') {
    const left = payload.triesLeft
    const warning = left === 1 ? ' You have 1 more try before a short pause.' : left === 2 ? ' You have 2 more tries before a short pause.' : ''
    return `That email, username or password is not right. Try again, or reset your password.${warning}`
  }
  // The request helper's own last-resort sentence names a status number; staff get a plain sentence instead.
  if (/\(HTTP \d+\)/.test(caught.message)) return 'SANTRA could not do that just now. Try again in a minute, or ask your site administrator.'
  return caught.message
}

/**
 * The name for the "you are here" tag: the server sends it with the sign-in options (the project when the site
 * runs one project, otherwise the organization). The last name seen is kept on this device, so the tag is
 * there at once on the next visit.
 */
function useSiteName(options: AuthOptions | null): string {
  const [remembered] = useState(() => {
    try { return window.localStorage.getItem(SITE_NAME_KEY) ?? '' } catch { return '' }
  })
  const given = typeof options?.siteName === 'string' ? options.siteName.trim() : ''
  useEffect(() => {
    if (!given) return
    try { window.localStorage.setItem(SITE_NAME_KEY, given) } catch { /* storage blocked */ }
  }, [given])
  return given || remembered
}

// ---------- Small form parts ----------

function TextField({ label, hint, invalid, className, inputClassName, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; invalid?: boolean; inputClassName?: string }) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} aria-describedby={hintId} aria-invalid={invalid || undefined} className={cn('field', inputClassName)} {...props} />
      {hint && <p id={hintId} className="mt-1.5 text-label leading-snug text-ink-3">{hint}</p>}
    </div>
  )
}

function PasswordField({ label, value, onChange, autoComplete, autoFocus, invalid, hint }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string; autoFocus?: boolean; invalid?: boolean; hint?: ReactNode }) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const readCapsLock = (event: KeyboardEvent<HTMLInputElement>) => setCapsLock(event.getModifierState('CapsLock'))
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={readCapsLock}
          onKeyUp={readCapsLock}
          onBlur={() => setCapsLock(false)}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={hint ? `${id}-caps ${id}-hint` : `${id}-caps`}
          className="field pr-[4.5rem]"
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          className="absolute inset-y-0.5 right-0.5 rounded-md px-3 text-label font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-controls={id}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-label leading-snug text-ink-3">{hint}</p>}
      {/* Always in the page, so a screen reader announces the hint when it appears. */}
      <p id={`${id}-caps`} aria-live="polite" className={capsLock ? 'mt-1.5 flex items-center gap-1.5 text-label leading-snug text-ink-2' : 'sr-only'}>
        {capsLock && <><SignMark tone="warning" size={12} />Caps Lock is on.</>}
      </p>
    </div>
  )
}

function CodeField({ value, onChange, label, hint, autoFocus = true, invalid }: { value: string; onChange: (value: string) => void; label: string; hint?: ReactNode; autoFocus?: boolean; invalid?: boolean }) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        autoFocus={autoFocus}
        aria-invalid={invalid || undefined}
        aria-describedby={hintId}
        className="field font-mono text-title font-semibold"
      />
      {hint && <p id={hintId} className="mt-1.5 text-label leading-snug text-ink-3">{hint}</p>}
    </div>
  )
}

/** A quiet text link. Every way out of a step other than its one button is one of these. */
function TextLink({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-10 items-center rounded-md text-left text-ui font-semibold text-action underline-offset-4 transition-colors hover:text-action-hover hover:underline disabled:cursor-not-allowed disabled:text-ink-3 disabled:no-underline"
    >
      {children}
    </button>
  )
}

function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>{children}</Button>
}

// ---------- The page ----------

export function LoginPage({ onLoggedIn, onDismiss, authRequired, notice }: {
  onLoggedIn: (result: LoginResponse) => void
  onDismiss?: () => void
  authRequired: boolean
  notice?: string | null
}) {
  const [linkCode] = useState(readActivationLink)
  const [view, setViewState] = useState<View>(linkCode !== null ? 'activate' : 'signin')
  const [options, setOptions] = useState<AuthOptions | null>(null)
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([])
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const firstRender = useRef(true)
  const now = useNow(1000)
  const siteName = useSiteName(options)

  // Sign in
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [sample, setSample] = useState('')
  // Forgot password
  const [resetIdentifier, setResetIdentifier] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [resendAt, setResendAt] = useState(0)
  // First-time set-up with an access code
  const [accessCode, setAccessCode] = useState(linkCode ?? '')
  const [activationEmail, setActivationEmail] = useState('')
  const [activation, setActivation] = useState<ActivationStartResponse | null>(null)
  const [emailCode, setEmailCode] = useState('')
  const [username, setUsername] = useState('')

  const emailEnabled = options?.email.enabled ?? false
  const codeMinutes = options?.codeMinutes ?? 10
  const minPasswordLength = options?.password?.minLength ?? DEFAULT_PASSWORD_LENGTH
  const passwordRule = options?.password?.rule || DEFAULT_PASSWORD_RULE
  const resendWait = Math.min(RESEND_SECONDS, Math.max(0, Math.ceil((resendAt - now) / 1000)))
  const passwordIssue = passwordProblem(newPassword, confirmPassword, minPasswordLength)

  useEffect(() => {
    const controller = new AbortController()
    getAuthOptions(controller.signal).then(setOptions).catch(() => { /* the page still works with the defaults */ })
    // Sample accounts, listed only when the server runs as a public demo (SENTRAVA_DEMO_SIGN_IN=true).
    getDemoAccounts(controller.signal)
      .then((result) => { if (result.visible && result.signIn) setDemoAccounts(result.accounts) })
      .catch(() => { /* the sample list is optional */ })
    return () => controller.abort()
  }, [])

  // A set-up link (#activate=ABCD-EFGH) fills in the code once; then the address is tidied up.
  useEffect(() => {
    if (linkCode === null) return
    try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`) } catch { /* ignore */ }
  }, [linkCode])

  // Move focus to the new heading so keyboard and screen-reader users know the screen changed.
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    headingRef.current?.focus()
  }, [view])

  const setView = useCallback((next: View) => {
    setError(null)
    setInfo(null)
    setViewState(next)
  }, [])

  const run = async (work: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await work()
    } catch (caught) {
      setError(failureText(caught))
    } finally {
      setBusy(false)
    }
  }

  // ---------- Actions ----------

  const signIn = (event: FormEvent) => {
    event.preventDefault()
    const name = identifier.trim()
    if (!name) { setError('Enter your email or username.'); return }
    if (!password) { setError('Enter your password.'); return }
    void run(async () => { onLoggedIn(await authLogin(name, password)) })
  }

  const chosenSample = demoAccounts.find((account) => account.username === sample) ?? demoAccounts[0]
  const signInSample = (event: FormEvent) => {
    event.preventDefault()
    if (!chosenSample) { setError('Choose a sample account first.'); return }
    void run(async () => { onLoggedIn(await authLogin(chosenSample.username, chosenSample.password)) })
  }

  const sendResetCode = (event?: FormEvent) => {
    event?.preventDefault()
    const name = resetIdentifier.trim()
    if (!name) { setError('Enter your email or username.'); return }
    void run(async () => {
      const result = await requestPasswordReset(name)
      setResendAt(Date.now() + RESEND_SECONDS * 1000)
      setResetCode('')
      setView('reset')
      setInfo(result.message)
    })
  }

  const saveNewPassword = (event: FormEvent) => {
    event.preventDefault()
    if (resetCode.length !== 6) { setError(emailEnabled ? 'Enter the 6-digit code from the email.' : 'Enter the 6-digit reset code.'); return }
    if (passwordIssue) { setError(passwordIssue); return }
    void run(async () => { onLoggedIn(await resetPassword({ identifier: resetIdentifier.trim(), code: resetCode, password: newPassword })) })
  }

  const beginActivation = (event?: FormEvent) => {
    event?.preventDefault()
    if (accessCode.replace('-', '').length !== 8) { setError('Enter the 8-character access code, like ABCD-EFGH.'); return }
    if (emailEnabled && !activationEmail.trim()) { setError('Enter your email address. We will send a code to it.'); return }
    void run(async () => {
      const result = await startActivation({ code: accessCode, email: activationEmail.trim() || undefined })
      setActivation(result)
      setUsername((current) => current || result.suggestedUsername)
      if (result.verification === 'email') {
        setResendAt(Date.now() + RESEND_SECONDS * 1000)
        setEmailCode('')
        setView('activate-verify')
        if (result.sent === false) setInfo('We sent a code a moment ago. Check your inbox and spam folder, or ask again in a minute.')
      } else {
        setView('activate-account')
      }
    })
  }

  const confirmEmail = (event: FormEvent) => {
    event.preventDefault()
    if (emailCode.length !== 6) { setError('Enter the 6-digit code from the email.'); return }
    void run(async () => {
      await verifyActivationEmail({ code: accessCode, email: activationEmail.trim(), verificationCode: emailCode })
      setView('activate-account')
    })
  }

  const usernameOk = /^[a-z0-9][a-z0-9._-]{2,40}$/.test(username.trim().toLowerCase())
  const createAccount = (event: FormEvent) => {
    event.preventDefault()
    const name = username.trim().toLowerCase()
    if (!usernameOk) { setError('Choose a username of 3 to 41 letters or numbers. Dots, dashes and underscores are fine, spaces are not.'); return }
    if (passwordIssue) { setError(passwordIssue); return }
    void run(async () => {
      onLoggedIn(await completeActivation({
        code: accessCode, email: activationEmail.trim() || undefined, verificationCode: activation?.verification === 'email' ? emailCode : undefined,
        username: name, password: newPassword,
      }))
    })
  }

  const openForgot = () => {
    setResetIdentifier((current) => current || identifier.trim())
    setNewPassword('')
    setConfirmPassword('')
    setView('forgot')
  }

  const openActivation = () => {
    setNewPassword('')
    setConfirmPassword('')
    setView('activate')
  }

  // ---------- Steps: the same column with a different heading and fields ----------

  const failed = Boolean(error)
  const errorBox = error && <InlineAlert tone="critical">{error}</InlineAlert>
  const infoBox = info && <InlineAlert tone="info">{info}</InlineAlert>
  const activationSteps = emailEnabled || activation?.verification === 'email' ? 3 : 2
  const resend = (send: () => void) => (
    resendWait > 0
      ? <p className="flex min-h-10 items-center text-ui text-ink-3">You can ask for a new code in {resendWait} {resendWait === 1 ? 'second' : 'seconds'}.</p>
      : <TextLink onClick={send} disabled={busy}>Send a new code</TextLink>
  )

  let title: string
  let step: string | undefined
  let content: ReactNode
  if (view === 'signin') {
    title = 'Sign in'
    content = (
      <>
        {notice && <InlineAlert tone="info">{notice}</InlineAlert>}
        <form onSubmit={signIn} className="space-y-4" noValidate>
          <TextField
            label="Email or username"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="email"
            autoFocus
            invalid={failed && !identifier.trim()}
          />
          <div>
            <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" invalid={failed && !password} />
            <TextLink onClick={openForgot}>Forgot password?</TextLink>
          </div>
          {errorBox}
          <SubmitButton busy={busy}>Sign in</SubmitButton>
        </form>
        <div className="flex flex-col items-start">
          <p className="flex flex-wrap items-center gap-x-1.5 text-ui text-ink-2">First time here? <TextLink onClick={openActivation}>Set up your account</TextLink></p>
          {demoAccounts.length > 0 && <TextLink onClick={() => setView('samples')}>Try a sample account</TextLink>}
          {!authRequired && onDismiss && <TextLink onClick={onDismiss}>Continue without signing in</TextLink>}
        </div>
      </>
    )
  } else if (view === 'samples') {
    title = 'Try a sample account'
    content = (
      <>
        <form onSubmit={signInSample} className="space-y-4" noValidate>
          <fieldset>
            <legend className="sr-only">Sample accounts</legend>
            <div className="divide-y divide-line-soft border-y border-line-soft">
              {demoAccounts.map((account) => (
                <label key={account.username} className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                  <input type="radio" name="sample-account" className="size-4 shrink-0 accent-action" checked={chosenSample?.username === account.username} onChange={() => setSample(account.username)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-semibold text-ink">{account.displayName}</span>
                    <span className="block truncate text-label text-ink-2">{account.roleLabel}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {errorBox}
          <SubmitButton busy={busy}>Sign in</SubmitButton>
        </form>
        <TextLink onClick={() => setView('signin')}>Back to sign in</TextLink>
      </>
    )
  } else if (view === 'forgot') {
    title = 'Reset your password'
    step = 'Step 1 of 2'
    content = (
      <>
        {options && !emailEnabled && <InlineAlert tone="warning">This site does not send email, so a code cannot reach you. Ask your site administrator to set a new password for you.</InlineAlert>}
        <form onSubmit={sendResetCode} className="space-y-4" noValidate>
          <TextField
            label="Email or username"
            value={resetIdentifier}
            onChange={(event) => setResetIdentifier(event.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="email"
            autoFocus
            hint={emailEnabled ? 'We will email you a 6-digit code.' : undefined}
            invalid={failed && !resetIdentifier.trim()}
          />
          {errorBox}
          <SubmitButton busy={busy}>Send code</SubmitButton>
        </form>
        <div className="flex flex-col items-start">
          <TextLink onClick={() => { if (!resetIdentifier.trim()) { setError('Enter your email or username first.'); return } setView('reset') }}>I already have a code</TextLink>
          <TextLink onClick={() => setView('signin')}>Back to sign in</TextLink>
        </div>
      </>
    )
  } else if (view === 'reset') {
    title = 'Choose a new password'
    step = 'Step 2 of 2'
    content = (
      <>
        {emailEnabled ? infoBox : <InlineAlert tone="warning">No email was sent, because this site does not send email. Ask your site administrator for the reset code or a new password.</InlineAlert>}
        <form onSubmit={saveNewPassword} className="space-y-4" noValidate>
          <CodeField value={resetCode} onChange={setResetCode} label={emailEnabled ? '6-digit code from the email' : '6-digit reset code'} hint={emailEnabled ? `The code works for ${codeMinutes} minutes.` : undefined} invalid={failed && resetCode.length !== 6} />
          <PasswordField label="New password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" hint={passwordRule} invalid={failed && Boolean(passwordIssue)} />
          <PasswordField label="New password again" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" invalid={failed && Boolean(passwordIssue)} />
          {errorBox}
          <SubmitButton busy={busy}>Save and sign in</SubmitButton>
        </form>
        <div className="flex flex-col items-start">
          {emailEnabled && resend(() => sendResetCode())}
          <TextLink onClick={() => setView('forgot')}>Back</TextLink>
        </div>
      </>
    )
  } else if (view === 'activate') {
    title = 'Set up your account'
    step = `Step 1 of ${activationSteps}`
    content = (
      <>
        <form onSubmit={beginActivation} className="space-y-4" noValidate>
          <TextField
            label="Access code"
            value={accessCode}
            onChange={(event) => setAccessCode(formatAccessCodeInput(event.target.value))}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            inputMode="text"
            hint="Your site administrator gives you this code. It looks like ABCD-EFGH."
            inputClassName="font-mono text-title font-semibold"
            invalid={failed && accessCode.replace('-', '').length !== 8}
          />
          <TextField
            label={emailEnabled ? 'Your email' : 'Your email (optional)'}
            type="email"
            value={activationEmail}
            onChange={(event) => setActivationEmail(event.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            hint={emailEnabled ? 'We will send a 6-digit code to it.' : undefined}
            invalid={failed && emailEnabled && !activationEmail.trim()}
          />
          {errorBox}
          <SubmitButton busy={busy}>Continue</SubmitButton>
        </form>
        <TextLink onClick={() => setView('signin')}>Back to sign in</TextLink>
      </>
    )
  } else if (view === 'activate-verify') {
    title = 'Enter the code'
    step = 'Step 2 of 3'
    content = (
      <>
        {infoBox}
        <form onSubmit={confirmEmail} className="space-y-4" noValidate>
          <CodeField
            value={emailCode}
            onChange={setEmailCode}
            label="6-digit code from the email"
            hint={<>Sent to <span className="font-semibold text-ink-2 wrap-anywhere">{activation?.emailHint || activationEmail}</span>. It works for {codeMinutes} minutes.</>}
            invalid={failed && emailCode.length !== 6}
          />
          {errorBox}
          <SubmitButton busy={busy}>Confirm email</SubmitButton>
        </form>
        <div className="flex flex-col items-start">
          {resend(() => beginActivation())}
          <TextLink onClick={() => setView('activate')}>Use a different email</TextLink>
        </div>
      </>
    )
  } else {
    title = 'Username and password'
    step = `Step ${activationSteps} of ${activationSteps}`
    content = (
      <>
        {activation && (
          <InlineAlert tone="success">
            Welcome, <span className="font-semibold text-ink">{activation.name}</span>. You are joining {activation.projects.join(', ')} as {activation.accessLabel}.
          </InlineAlert>
        )}
        <form onSubmit={createAccount} className="space-y-4" noValidate>
          <TextField
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value.toLowerCase().replace(/\s+/g, ''))}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            hint="Letters, numbers, dots or dashes. No spaces."
            invalid={failed && !usernameOk}
          />
          <PasswordField label="Password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" hint={passwordRule} invalid={failed && Boolean(passwordIssue)} />
          <PasswordField label="Password again" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" invalid={failed && Boolean(passwordIssue)} />
          {errorBox}
          <SubmitButton busy={busy}>Create account</SubmitButton>
        </form>
        <TextLink onClick={() => setView(activation?.verification === 'email' ? 'activate-verify' : 'activate')}>Back</TextLink>
      </>
    )
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <main className="mx-auto w-full max-w-[23.75rem] px-5 pb-10 pt-[max(1.5rem,env(safe-area-inset-top))] sm:pt-[max(3rem,calc(50dvh-20rem))]">
        <BrandLockup size={34} animated={false} />

        {/* Where you are: the site, in the same black tag with a yellow dot that marks the current page in the side menu. */}
        <div className="mt-10 flex min-h-7 items-center justify-between gap-3">
          {siteName ? (
            <span className="inline-flex h-7 min-w-0 items-center gap-2 rounded-md bg-ink px-2.5 text-label font-semibold text-canvas">
              <span className="size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
              <span className="truncate">{siteName}</span>
            </span>
          ) : <span />}
          {step && <span className="tabular shrink-0 text-label text-ink-3">{step}</span>}
        </div>
        <h1 ref={headingRef} tabIndex={-1} className="mt-3 font-display text-h2 font-bold leading-tight text-ink outline-none">{title}</h1>

        <div className="mt-6 space-y-4">{content}</div>
      </main>
    </div>
  )
}
