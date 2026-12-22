// The sign-in page. It is drawn as the pass a worker shows at the gate: a plain concrete page with one card
// on it (a punched slot, an asphalt band with the name, one yellow rule) and one line of help underneath.
// Sign in, reset a password and set up a new account are all the same card with a different title and fields.
import { ArrowLeft, ChevronRight, Moon, Sun } from 'lucide-react'
import {
  useCallback, useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject,
} from 'react'
import {
  ApiError, authLogin, completeActivation, getAuthOptions, getDemoAccounts, requestPasswordReset, resetPassword, startActivation, verifyActivationEmail,
} from '../lib/api'
import type { ActivationStartResponse, AuthOptions, DemoAccount, LoginResponse } from '../lib/types'
import { useNow } from '../lib/hooks'
import { useTheme } from '../lib/theme'
import { cn } from '../lib/utils'
import { ShieldMark, Wordmark } from '../components/brand/Logo'
import { Button, IconButton, SignMark } from '../components/ui/primitives'
import { InlineAlert } from '../components/ui/states'

type View = 'signin' | 'forgot' | 'reset' | 'activate' | 'activate-verify' | 'activate-account'

const RESEND_SECONDS = 60
const ACCESS_CODE_CHARS = /[^23456789ABCDEFGHJKMNPQRSTUVWXYZ]/g
/** Used until the server has sent its password rule (GET /api/auth/options). */
const DEFAULT_PASSWORD_LENGTH = 8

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

function passwordChecks(password: string, confirm: string, minLength: number) {
  return [
    { id: 'length', label: `At least ${minLength} characters`, ok: password.length >= minLength },
    { id: 'mix', label: 'Letters and numbers', ok: /\p{L}/u.test(password) && /\d/.test(password) },
    { id: 'match', label: 'Both passwords are the same', ok: password.length > 0 && password === confirm },
  ]
}

/** What to tell the person when a request fails: what went wrong and what to do next. */
function failureText(caught: unknown): string {
  if (!(caught instanceof ApiError)) return (caught as Error).message
  // status 0 means the server could not be reached at all.
  if (caught.status === 0) return 'We could not reach SENTRAVA. Check your internet connection and try again.'
  const payload = caught.payload && typeof caught.payload === 'object' ? caught.payload as { code?: unknown; triesLeft?: unknown } : null
  if (payload?.code === 'WRONG_SIGN_IN') {
    const left = payload.triesLeft
    const warning = left === 1 ? ' You have 1 more try before a short pause.' : left === 2 ? ' You have 2 more tries before a short pause.' : ''
    return `That email, username or password is not right. Try again, or reset your password.${warning}`
  }
  // The request helper's own last-resort sentence names a status number; staff get a plain sentence instead.
  if (/\(HTTP \d+\)/.test(caught.message)) return 'SENTRAVA could not do that just now. Try again in a minute, or ask your site administrator.'
  return caught.message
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

function PasswordField({ label, value, onChange, autoComplete, autoFocus, invalid }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string; autoFocus?: boolean; invalid?: boolean }) {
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
          aria-describedby={`${id}-caps`}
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
      {/* Always in the page, so a screen reader announces the hint when it appears. */}
      <p id={`${id}-caps`} aria-live="polite" className={capsLock ? 'mt-1.5 flex items-center gap-1.5 text-label leading-snug text-ink-2' : 'sr-only'}>
        {capsLock && <><SignMark tone="warning" size={12} />Caps Lock is on.</>}
      </p>
    </div>
  )
}

function CodeField({ value, onChange, label, autoFocus = true, invalid }: { value: string; onChange: (value: string) => void; label: string; autoFocus?: boolean; invalid?: boolean }) {
  const id = useId()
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
        className="field font-mono text-title font-semibold"
      />
    </div>
  )
}

/** The password rule as a checklist that ticks while the person types: a green square when met, a grey ring when not. */
function PasswordChecklist({ password, confirm, minLength }: { password: string; confirm: string; minLength: number }) {
  return (
    <ul className="space-y-1.5" aria-label="Password rules">
      {passwordChecks(password, confirm, minLength).map((check) => (
        <li key={check.id} className={cn('flex items-center gap-2 text-ui leading-snug', check.ok ? 'text-ink' : 'text-ink-2')}>
          <SignMark tone={check.ok ? 'success' : 'neutral'} size={12} />
          {check.label}
          <span className="sr-only">{check.ok ? ', done' : ', not yet'}</span>
        </li>
      ))}
    </ul>
  )
}

function LinkButton({ onClick, children, disabled, className }: { onClick: () => void; children: ReactNode; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn('inline-flex min-h-10 items-center gap-1.5 rounded-md text-ui font-semibold text-action underline decoration-1 underline-offset-4 transition-colors hover:text-action-hover hover:decoration-2 disabled:cursor-not-allowed disabled:text-ink-3 disabled:no-underline', className)}
    >
      {children}
    </button>
  )
}

function SubmitButton({ busy, busyLabel, children }: { busy: boolean; busyLabel: string; children: ReactNode }) {
  return <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>{busy ? busyLabel : children}</Button>
}

function ViewHeader({ title, description, step, onBack, backLabel = 'Back', headingRef }: { title: string; description?: ReactNode; step?: { current: number; total: number }; onBack?: () => void; backLabel?: string; headingRef: RefObject<HTMLHeadingElement | null> }) {
  return (
    <header>
      {(onBack || step) && (
        <div className="-mt-2 mb-2 flex min-h-10 items-center justify-between gap-3">
          {onBack ? <LinkButton onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{backLabel}</LinkButton> : <span />}
          {step && <p className="text-label font-medium text-ink-3">Step {step.current} of {step.total}</p>}
        </div>
      )}
      <h1 ref={headingRef} tabIndex={-1} className="font-display text-h2 font-bold leading-[1.05] text-ink outline-none sm:text-h1">{title}</h1>
      {description && <p className="mt-2 text-pretty text-body leading-relaxed text-ink-2">{description}</p>}
    </header>
  )
}

// ---------- The page ----------

export function LoginPage({ onLoggedIn, onDismiss, authRequired, notice }: {
  onLoggedIn: (result: LoginResponse) => void
  onDismiss?: () => void
  authRequired: boolean
  notice?: string | null
}) {
  const { resolvedTheme, setTheme } = useTheme()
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

  // Sign in
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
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
  const resendWait = Math.min(RESEND_SECONDS, Math.max(0, Math.ceil((resendAt - now) / 1000)))
  const passwordReady = passwordChecks(newPassword, confirmPassword, minPasswordLength).every((check) => check.ok)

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
    if (!name || !password) { setError('Enter your email or username, and your password.'); return }
    void run(async () => { onLoggedIn(await authLogin(name, password)) })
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
    if (resetCode.length !== 6) { setError('Enter the 6-digit code from the email.'); return }
    if (!passwordReady) { setError('Your new password does not meet the rules yet. Check the list under the password boxes.'); return }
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
    if (!usernameOk) { setError('Choose a username with 3 to 41 letters or numbers. Dots, dashes and underscores are fine. No spaces.'); return }
    if (!passwordReady) { setError('Your password does not meet the rules yet. Check the list under the password boxes.'); return }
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

  const chooseDemoAccount = (account: DemoAccount) => {
    setIdentifier(account.username)
    setPassword(account.password)
    setError(null)
  }
  const sharedDemoPassword = demoAccounts.length > 0 && demoAccounts.every((account) => account.password === demoAccounts[0].password)
    ? demoAccounts[0].password
    : null

  // ---------- Views: the same pass with a different title and fields ----------

  const failed = Boolean(error)
  const errorBox = error && <InlineAlert tone="critical">{error}</InlineAlert>
  const infoBox = info && <InlineAlert tone="info">{info}</InlineAlert>
  const activationSteps = emailEnabled || activation?.verification === 'email' ? 3 : 2
  const resendCountdown = <>You can ask for a new code in {resendWait} {resendWait === 1 ? 'second' : 'seconds'}.</>

  let content: ReactNode
  if (view === 'signin') {
    content = (
      <>
        <ViewHeader headingRef={headingRef} title="Sign in" />
        {notice && <div className="mt-4"><InlineAlert tone="info">{notice}</InlineAlert></div>}
        <form onSubmit={signIn} className="mt-5 space-y-4" noValidate>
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
          <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" invalid={failed && !password} />
          {errorBox}
          <SubmitButton busy={busy} busyLabel="Signing in…">Sign in</SubmitButton>
        </form>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6">
          <LinkButton onClick={openForgot}>Forgot password?</LinkButton>
          <p className="text-ui text-ink-2">First time here? <LinkButton onClick={openActivation}>Set up your account</LinkButton></p>
        </div>

        {demoAccounts.length > 0 && (
          <details className="group mt-3 border-t border-line-soft pt-2">
            <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-md text-ui font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
              <ChevronRight size={16} className="shrink-0 text-ink-3 group-open:rotate-90" aria-hidden="true" />
              Try a sample account
            </summary>
            <p className="mt-1 text-label leading-relaxed text-ink-2">
              Pick one to fill in the form. The sample data resets by itself.
              {sharedDemoPassword && <> They all use the password <span className="font-mono font-semibold text-ink">{sharedDemoPassword}</span>.</>}
            </p>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {demoAccounts.map((account) => (
                <li key={account.username} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => chooseDemoAccount(account)}
                    aria-label={`Use the sample account of ${account.displayName}, ${account.roleLabel}`}
                    aria-pressed={identifier === account.username}
                    className={cn('w-full rounded-lg border px-3 py-2 text-left transition-colors', identifier === account.username ? 'border-action bg-info-soft' : 'border-line-strong bg-surface hover:bg-surface-2')}
                  >
                    <span className="block truncate text-ui font-semibold text-ink">{account.displayName}</span>
                    <span className="block truncate text-label text-ink-2">{account.roleLabel}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}

        {!authRequired && onDismiss && (
          <div className="mt-3 border-t border-line-soft pt-5">
            <Button className="w-full" onClick={onDismiss}>Continue without signing in</Button>
            <p className="mt-2 text-center text-label leading-snug text-ink-3">Sign-in is not required here.</p>
          </div>
        )}
      </>
    )
  } else if (view === 'forgot') {
    content = (
      <>
        <ViewHeader
          headingRef={headingRef}
          onBack={() => setView('signin')}
          backLabel="Back to sign in"
          step={{ current: 1, total: 2 }}
          title="Reset your password"
          description="Enter your email or username. We will email you a 6-digit code."
        />
        {options && !emailEnabled && (
          <div className="mt-4">
            <InlineAlert tone="warning" title="Email is not set up on this site">A code cannot reach you by email. Ask your site administrator to set a new password for you.</InlineAlert>
          </div>
        )}
        <form onSubmit={sendResetCode} className="mt-5 space-y-4" noValidate>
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
            invalid={failed && !resetIdentifier.trim()}
          />
          {errorBox}
          <SubmitButton busy={busy} busyLabel="Sending…">Send code</SubmitButton>
        </form>
        <div className="mt-3">
          <LinkButton onClick={() => { if (!resetIdentifier.trim()) { setError('Enter your email or username first.'); return } setView('reset') }}>I already have a code</LinkButton>
        </div>
      </>
    )
  } else if (view === 'reset') {
    content = (
      <>
        <ViewHeader
          headingRef={headingRef}
          onBack={() => setView('forgot')}
          step={{ current: 2, total: 2 }}
          title="Choose a new password"
          description={emailEnabled
            ? <>Enter the code from the email, then choose a new password.{!info && <> The code works for {codeMinutes} minutes.</>}</>
            : <>If you already have a reset code, enter it here with a new password.</>}
        />
        {emailEnabled
          ? infoBox && <div className="mt-4">{infoBox}</div>
          : <div className="mt-4"><InlineAlert tone="warning" title="No email was sent">Email is not set up on this site. Ask your site administrator to set a new password for you.</InlineAlert></div>}
        <form onSubmit={saveNewPassword} className="mt-5 space-y-4" noValidate>
          <CodeField value={resetCode} onChange={setResetCode} label={emailEnabled ? '6-digit code from the email' : '6-digit reset code'} invalid={failed && resetCode.length !== 6} />
          <PasswordField label="New password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" invalid={failed && !passwordReady} />
          <PasswordField label="Type the new password again" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" invalid={failed && !passwordReady} />
          <PasswordChecklist password={newPassword} confirm={confirmPassword} minLength={minPasswordLength} />
          {errorBox}
          <SubmitButton busy={busy} busyLabel="Saving…">Save and sign in</SubmitButton>
        </form>
        {emailEnabled && (
          <p className="mt-3 text-ui text-ink-2">
            No email?{' '}
            {resendWait > 0 ? resendCountdown : <LinkButton onClick={() => sendResetCode()} disabled={busy}>Send a new code</LinkButton>}
          </p>
        )}
        <p className="mt-2 text-label leading-relaxed text-ink-3">{emailEnabled ? 'Check your spam folder too. ' : ''}Saving a new password signs you out on your other devices.</p>
      </>
    )
  } else if (view === 'activate') {
    content = (
      <>
        <ViewHeader
          headingRef={headingRef}
          onBack={() => setView('signin')}
          backLabel="Back to sign in"
          step={{ current: 1, total: activationSteps }}
          title="Set up your account"
          description="Enter the access code your site administrator gave you."
        />
        <form onSubmit={beginActivation} className="mt-5 space-y-4" noValidate>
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
            hint="8 letters and numbers, like ABCD-EFGH. Capitals and the dash are added for you."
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
            hint={emailEnabled ? 'We will send a 6-digit code to this email to check it is yours.' : 'With an email you can sign in with it and reset your password later.'}
            invalid={failed && emailEnabled && !activationEmail.trim()}
          />
          {options && !emailEnabled && <InlineAlert tone="info">This site does not send email codes. Your access code is enough.</InlineAlert>}
          {errorBox}
          <SubmitButton busy={busy} busyLabel="Checking…">Continue</SubmitButton>
        </form>
      </>
    )
  } else if (view === 'activate-verify') {
    content = (
      <>
        <ViewHeader
          headingRef={headingRef}
          onBack={() => setView('activate')}
          step={{ current: 2, total: 3 }}
          title="Enter the code"
          description={<>We sent a 6-digit code to <span className="font-semibold text-ink wrap-anywhere">{activation?.emailHint || activationEmail}</span>. It works for {codeMinutes} minutes.</>}
        />
        {infoBox && <div className="mt-4">{infoBox}</div>}
        <form onSubmit={confirmEmail} className="mt-5 space-y-4" noValidate>
          <CodeField value={emailCode} onChange={setEmailCode} label="6-digit code from the email" invalid={failed && emailCode.length !== 6} />
          {errorBox}
          <SubmitButton busy={busy} busyLabel="Checking…">Confirm email</SubmitButton>
        </form>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6">
          <p className="text-ui text-ink-2">
            No email?{' '}
            {resendWait > 0 ? resendCountdown : <LinkButton onClick={() => beginActivation()} disabled={busy}>Send a new code</LinkButton>}
          </p>
          <LinkButton onClick={() => setView('activate')}>Use a different email</LinkButton>
        </div>
      </>
    )
  } else {
    content = (
      <>
        <ViewHeader
          headingRef={headingRef}
          onBack={() => setView(activation?.verification === 'email' ? 'activate-verify' : 'activate')}
          step={{ current: activationSteps, total: activationSteps }}
          title="Username and password"
          description="Choose a username and a password. You will use them every time you sign in."
        />
        {activation && (
          <div className="mt-4">
            <InlineAlert tone="success" title={`Welcome, ${activation.name}`}>
              You are joining as <span className="font-semibold text-ink">{activation.accessLabel}</span> for {activation.projects.join(', ')}.
              {activation.verification === 'none' && activation.emailHint && <> Your email is {activation.emailHint}.</>}
            </InlineAlert>
          </div>
        )}
        <form onSubmit={createAccount} className="mt-5 space-y-4" noValidate>
          <TextField
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value.toLowerCase().replace(/\s+/g, ''))}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            hint={activation?.emailHint ? 'Letters, numbers, dots or dashes. You can also sign in with your email.' : 'Letters, numbers, dots or dashes. No spaces.'}
            invalid={failed && !usernameOk}
          />
          <PasswordField label="Password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" invalid={failed && !passwordReady} />
          <PasswordField label="Type the password again" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" invalid={failed && !passwordReady} />
          <PasswordChecklist password={newPassword} confirm={confirmPassword} minLength={minPasswordLength} />
          {errorBox}
          <SubmitButton busy={busy} busyLabel="Creating your account…">Create account and sign in</SubmitButton>
        </form>
      </>
    )
  }

  const help = view === 'activate' ? 'No access code yet? Ask your site administrator.' : 'Trouble signing in? Ask your site administrator.'

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <main className="mx-auto w-full max-w-[472px] px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))] sm:pt-[max(3rem,calc(50dvh-20rem))]">
        <div className="surface overflow-hidden">
          {/* The punched slot of a pass that hangs from a lanyard: it shows the concrete page behind the card. */}
          <div className="flex h-7 items-center justify-center sm:h-9" aria-hidden="true">
            <span className="h-2.5 w-12 rounded-sm border border-line-strong bg-canvas sm:h-3 sm:w-14" />
          </div>
          {/* The asphalt band is always dark, so its tokens are the dark ones whatever the page theme is. */}
          <div data-theme="dark" className="flex items-center justify-between gap-3 border-t border-line bg-sidebar py-2 pl-5 pr-3 sm:py-3 sm:pl-7 sm:pr-5">
            <div className="flex min-w-0 items-center gap-3">
              <ShieldMark size={36} />
              <Wordmark className="text-title" />
            </div>
            <IconButton label={resolvedTheme === 'dark' ? 'Use light colours' : 'Use dark colours'} onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>
              {resolvedTheme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
            </IconButton>
          </div>
          <div className="lane-line" aria-hidden="true" />
          <div className="px-5 pb-6 pt-6 sm:px-7 sm:pb-7">{content}</div>
        </div>
        <p className="mt-4 text-center text-label leading-snug text-ink-2">{help}</p>
      </main>
    </div>
  )
}
