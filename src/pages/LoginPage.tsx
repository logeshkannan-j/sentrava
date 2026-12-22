import {
  ArrowLeft, ArrowRight, Check, Eye, EyeOff, Info, KeyRound, Loader2, Mail, MailCheck, Moon, ShieldCheck, Sparkles, Sun, UserRound,
} from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import {
  ApiError, authLogin, completeActivation, getAuthOptions, getDemoAccounts, requestPasswordReset, resetPassword, startActivation, verifyActivationEmail,
} from '../lib/api'
import type { ActivationStartResponse, AuthOptions, DemoAccount, LoginResponse } from '../lib/types'
import { useNow } from '../lib/hooks'
import { useTheme } from '../lib/theme'
import { cn } from '../lib/utils'
import { BrandLockup, ShieldMark } from '../components/brand/Logo'

type View = 'signin' | 'forgot' | 'reset' | 'activate' | 'activate-verify' | 'activate-account'

const RESEND_SECONDS = 60
const ACCESS_CODE_CHARS = /[^23456789ABCDEFGHJKMNPQRSTUVWXYZ]/g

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

function passwordChecks(password: string, confirm: string) {
  return [
    { id: 'length', label: 'At least 8 characters', ok: password.length >= 8 },
    { id: 'mix', label: 'Letters and numbers', ok: /\p{L}/u.test(password) && /\d/.test(password) },
    { id: 'match', label: 'Both passwords match', ok: password.length > 0 && password === confirm },
  ]
}

// ---------- Small form parts ----------

const inputClass = 'h-12 w-full rounded-xl border border-line bg-[var(--input)] px-3.5 text-[14px] font-medium text-ink outline-none transition-[border-color,box-shadow] placeholder:text-ink-3 hover:border-ink-3/50 focus:border-gold-bright focus:ring-[3px] focus:ring-[var(--gold-ring)] aria-[invalid=true]:border-critical'

function Field({ label, hint, action, icon, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[12.5px] font-bold text-ink-2">{label}</label>
        {action}
      </div>
      <div className="relative">
        {icon && <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true">{icon}</span>}
        <input id={id} aria-describedby={hintId} className={cn(inputClass, icon ? 'pl-10' : '')} {...props} />
      </div>
      {hint && <p id={hintId} className="mt-1.5 text-[11.5px] leading-relaxed text-ink-3">{hint}</p>}
    </div>
  )
}

function PasswordField({ label, value, onChange, autoComplete, action, autoFocus }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string; action?: ReactNode; autoFocus?: boolean }) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[12.5px] font-bold text-ink-2">{label}</label>
        {action}
      </div>
      <div className="relative">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true"><KeyRound size={16} /></span>
        <input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          autoCapitalize="none"
          spellCheck={false}
          className={cn(inputClass, 'pl-10 pr-12')}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          className="absolute right-1.5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink"
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-controls={id}
          aria-pressed={visible}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  )
}

function CodeField({ value, onChange, label = '6-digit code from the email', autoFocus = true }: { value: string; onChange: (value: string) => void; label?: string; autoFocus?: boolean }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[12.5px] font-bold text-ink-2">{label}</label>
      <input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        autoFocus={autoFocus}
        placeholder="••••••"
        className={cn(inputClass, 'h-14 text-center font-mono text-[24px] font-bold tracking-[0.5em] placeholder:tracking-[0.5em] placeholder:text-ink-3/40')}
      />
    </div>
  )
}

function PasswordChecklist({ password, confirm }: { password: string; confirm: string }) {
  return (
    <ul className="grid gap-1 rounded-xl border border-line-soft bg-surface-2/60 px-3.5 py-2.5 text-[12px]" aria-label="Password rules">
      {passwordChecks(password, confirm).map((check) => (
        <li key={check.id} className={cn('flex items-center gap-2 font-semibold', check.ok ? 'text-success' : 'text-ink-3')}>
          <span className={cn('grid size-4 shrink-0 place-items-center rounded-full border', check.ok ? 'border-success bg-success text-white dark:text-[#0e1524]' : 'border-line')} aria-hidden="true">
            {check.ok && <Check size={10} strokeWidth={3.2} />}
          </span>
          {check.label}
          <span className="sr-only">{check.ok ? ' — done' : ' — not yet'}</span>
        </li>
      ))}
    </ul>
  )
}

function Alert({ tone, children }: { tone: 'error' | 'info' | 'success'; children: ReactNode }) {
  const styles = {
    error: 'border-critical/30 bg-critical-soft text-critical',
    info: 'border-info/30 bg-info-soft text-ink-2',
    success: 'border-success/30 bg-success-soft text-ink-2',
  }[tone]
  const Icon = tone === 'success' ? MailCheck : Info
  return (
    <div className={cn('flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[12.5px] leading-relaxed', styles)} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={15} className={cn('mt-0.5 shrink-0', tone === 'error' ? 'text-critical' : tone === 'success' ? 'text-success' : 'text-info')} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function PrimaryButton({ busy, busyLabel, children, icon }: { busy: boolean; busyLabel: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[linear-gradient(120deg,#8DB9F0,#B9CFF2_55%,#F5B69E)] px-4 text-[14px] font-extrabold text-[#13213A] shadow-[0_14px_28px_-16px_rgba(47,101,157,.8)] transition-all hover:brightness-[1.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60"
    >
      {busy ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : icon}
      {busy ? busyLabel : children}
    </button>
  )
}

function LinkButton({ onClick, children, disabled, className }: { onClick: () => void; children: ReactNode; disabled?: boolean; className?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={cn('rounded-md text-[12.5px] font-bold text-gold underline-offset-4 transition-colors hover:underline disabled:cursor-not-allowed disabled:text-ink-3 disabled:no-underline', className)}>
      {children}
    </button>
  )
}

function ViewHeader({ title, description, step, onBack, backLabel, headingRef }: { title: string; description?: ReactNode; step?: { current: number; total: number }; onBack?: () => void; backLabel?: string; headingRef: React.RefObject<HTMLHeadingElement | null> }) {
  return (
    <div>
      {(onBack || step) && (
        <div className="mb-5 flex items-center justify-between gap-3">
          {onBack ? (
            <button type="button" onClick={onBack} className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[12.5px] font-bold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink">
              <ArrowLeft size={15} aria-hidden="true" />{backLabel ?? 'Back'}
            </button>
          ) : <span />}
          {step && (
            <div className="flex items-center gap-2" aria-label={`Step ${step.current} of ${step.total}`}>
              <span className="text-[11px] font-bold text-ink-3" aria-hidden="true">Step {step.current} of {step.total}</span>
              <span className="flex gap-1" aria-hidden="true">
                {Array.from({ length: step.total }).map((_, index) => (
                  <span key={index} className={cn('h-1.5 w-5 rounded-full transition-colors', index < step.current ? 'bg-gold-bright' : 'bg-surface-3')} />
                ))}
              </span>
            </div>
          )}
        </div>
      )}
      <h2 ref={headingRef} tabIndex={-1} className="font-display text-[24px] font-semibold leading-tight tracking-[-0.025em] text-ink outline-none">{title}</h2>
      {description && <div className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{description}</div>}
    </div>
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
  // Activation
  const [accessCode, setAccessCode] = useState(linkCode ?? '')
  const [activationEmail, setActivationEmail] = useState('')
  const [activation, setActivation] = useState<ActivationStartResponse | null>(null)
  const [emailCode, setEmailCode] = useState('')
  const [username, setUsername] = useState('')

  const emailEnabled = options?.email.enabled ?? false
  const codeMinutes = options?.codeMinutes ?? 10
  const resendWait = Math.min(RESEND_SECONDS, Math.max(0, Math.ceil((resendAt - now) / 1000)))

  useEffect(() => {
    const controller = new AbortController()
    getAuthOptions(controller.signal).then(setOptions).catch(() => { /* the page still works with the defaults */ })
    // Sample accounts, listed only when the server runs as a public demo (SENTRAVA_DEMO_SIGN_IN=true).
    getDemoAccounts(controller.signal)
      .then((result) => { if (result.visible && result.signIn) setDemoAccounts(result.accounts) })
      .catch(() => { /* the demo list is optional */ })
    return () => controller.abort()
  }, [])

  // An activation link (#activate=ABCD-EFGH) fills in the code once; then the address is tidied up.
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
      // status 0 means the server could not be reached at all.
      setError(caught instanceof ApiError && caught.status === 0
        ? 'We could not reach SENTRAVA. Check your internet connection and try again.'
        : (caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // ---------- Actions ----------

  const signIn = (event: FormEvent) => {
    event.preventDefault()
    const name = identifier.trim()
    if (!name || !password) { setError('Enter your username or email, and your password.'); return }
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
    if (!passwordChecks(newPassword, confirmPassword).every((check) => check.ok)) { setError('Your new password does not meet the rules yet. Check the list below the password boxes.'); return }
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

  const createAccount = (event: FormEvent) => {
    event.preventDefault()
    const name = username.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9._-]{2,40}$/.test(name)) { setError('Pick a username of 3–41 letters or numbers. Dots, dashes and underscores are fine; no spaces.'); return }
    if (!passwordChecks(newPassword, confirmPassword).every((check) => check.ok)) { setError('Your password does not meet the rules yet. Check the list below the password boxes.'); return }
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

  // ---------- Screens ----------

  const errorBox = error && <Alert tone="error">{error}</Alert>
  const infoBox = info && <Alert tone="success">{info}</Alert>
  const activationSteps = emailEnabled || activation?.verification === 'email' ? 3 : 2

  let content: ReactNode
  if (view === 'signin') {
    content = (
      <>
        <ViewHeader headingRef={headingRef} title="Sign in" description="Welcome back. Use your username or email." />
        {notice && <div className="mt-4"><Alert tone="info">{notice}</Alert></div>}
        <form onSubmit={signIn} className="mt-6 space-y-4" noValidate>
          <Field
            label="Username or email"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            icon={<UserRound size={16} />}
            placeholder="e.g. meera.s"
          />
          <PasswordField
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            action={<LinkButton onClick={openForgot}>Forgot password?</LinkButton>}
          />
          {errorBox}
          <PrimaryButton busy={busy} busyLabel="Signing in…" icon={<ShieldCheck size={17} aria-hidden="true" />}>Sign in</PrimaryButton>
        </form>

        <div className="my-6 flex items-center gap-3 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-3" aria-hidden="true">
          <span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" />
        </div>
        <button
          type="button"
          onClick={openActivation}
          className="group flex w-full items-center gap-3 rounded-xl border border-line bg-surface-2/60 px-4 py-3 text-left transition-colors hover:border-gold-bright/60 hover:bg-gold-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gold-soft text-gold" aria-hidden="true"><Sparkles size={18} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-bold text-ink">First time here? Activate your account</span>
            <span className="block text-[12px] text-ink-2">Use the access code from your site administrator.</span>
          </span>
          <ArrowRight size={16} className="shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-gold" aria-hidden="true" />
        </button>

        {demoAccounts.length > 0 && (
          <section className="mt-6 rounded-xl border border-gold-bright/30 bg-gold-soft/50 p-3.5" aria-label="Demo accounts">
            <div className="text-[12.5px] font-bold text-ink">Try a demo account</div>
            <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">
              Sample data that resets by itself. Pick an account to fill in the form{sharedDemoPassword ? <>; the password for all of them is <span className="font-mono font-semibold text-ink">{sharedDemoPassword}</span>.</> : '.'}
            </p>
            <div className="mt-2.5 grid max-h-[188px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
              {demoAccounts.map((account) => (
                <button
                  key={account.username}
                  type="button"
                  onClick={() => chooseDemoAccount(account)}
                  aria-label={`Use the demo account of ${account.displayName}, ${account.roleLabel}`}
                  aria-pressed={identifier === account.username}
                  className={cn('min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors', identifier === account.username ? 'border-gold-bright/70 bg-surface ring-2 ring-[var(--gold-ring)]' : 'border-line bg-surface/80 hover:border-gold-bright/60 hover:bg-surface')}
                >
                  <span className="block truncate text-[12px] font-bold text-ink">{account.displayName}</span>
                  <span className="block truncate text-[11px] text-ink-2">{account.roleLabel}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {!authRequired && onDismiss && (
          <button type="button" onClick={onDismiss} className="mt-4 w-full rounded-xl px-3 py-2.5 text-[12.5px] font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink">
            Continue without signing in <span className="text-ink-3">· local developer mode</span>
          </button>
        )}
      </>
    )
  } else if (view === 'forgot') {
    content = (
      <>
        <ViewHeader headingRef={headingRef} onBack={() => setView('signin')} backLabel="Back to sign in" step={{ current: 1, total: 2 }} title="Forgot your password?" description="Enter your email or username. We will email you a 6-digit code to set a new password." />
        {options && !emailEnabled && (
          <div className="mt-4">
            <Alert tone="info">
              <span className="font-bold text-ink">Email is not set up on this site yet,</span> so the code cannot reach you by email. Ask your site administrator to set a new password for you in Users &amp; Access.
            </Alert>
          </div>
        )}
        <form onSubmit={sendResetCode} className="mt-6 space-y-4" noValidate>
          <Field
            label="Email or username"
            value={resetIdentifier}
            onChange={(event) => setResetIdentifier(event.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            icon={<Mail size={16} />}
          />
          {errorBox}
          <PrimaryButton busy={busy} busyLabel="Sending…" icon={<Mail size={17} aria-hidden="true" />}>Send code</PrimaryButton>
        </form>
        <div className="mt-5 text-center">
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
          title={emailEnabled ? 'Check your email' : 'Enter your code'}
          description={emailEnabled
            ? <>Enter the code we sent and choose a new password. The code works for {codeMinutes} minutes.</>
            : <>If you already have a reset code, enter it with a new password.</>}
        />
        {emailEnabled
          ? infoBox && <div className="mt-4">{infoBox}</div>
          : <div className="mt-4"><Alert tone="info"><span className="font-bold text-ink">No email was sent,</span> because email is not set up on this site. Ask your site administrator to set a new password for you in Users &amp; Access.</Alert></div>}
        <form onSubmit={saveNewPassword} className="mt-6 space-y-4" noValidate>
          <CodeField value={resetCode} onChange={setResetCode} label={emailEnabled ? undefined : '6-digit reset code'} />
          <PasswordField label="New password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" />
          <PasswordField label="Type the new password again" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" />
          <PasswordChecklist password={newPassword} confirm={confirmPassword} />
          {errorBox}
          <PrimaryButton busy={busy} busyLabel="Saving…" icon={<ShieldCheck size={17} aria-hidden="true" />}>Save and sign in</PrimaryButton>
        </form>
        {emailEnabled && (
          <p className="mt-5 text-center text-[12.5px] text-ink-2">
            No email?{' '}
            {resendWait > 0
              ? <span className="font-semibold text-ink-3">You can ask for a new code in {resendWait}s.</span>
              : <LinkButton onClick={() => sendResetCode()} disabled={busy}>Send a new code</LinkButton>}
          </p>
        )}
        <p className="mt-2 text-center text-[11.5px] leading-relaxed text-ink-3">{emailEnabled ? 'Check your spam folder too. ' : ''}Saving a new password signs you out on other devices.</p>
      </>
    )
  } else if (view === 'activate') {
    content = (
      <>
        <ViewHeader headingRef={headingRef} onBack={() => setView('signin')} backLabel="Back to sign in" step={{ current: 1, total: activationSteps }} title="Activate your account" description="Your site administrator gives you an access code. Enter it here to create your sign-in." />
        <form onSubmit={beginActivation} className="mt-6 space-y-4" noValidate>
          <Field
            label="Access code"
            value={accessCode}
            onChange={(event) => setAccessCode(formatAccessCodeInput(event.target.value))}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            inputMode="text"
            placeholder="ABCD-EFGH"
            hint="8 letters and numbers. Capitals and the dash are added for you."
            className="[&_input]:font-mono [&_input]:text-[17px] [&_input]:tracking-[0.18em]"
          />
          <Field
            label={emailEnabled ? 'Your email' : 'Your email (optional)'}
            type="email"
            value={activationEmail}
            onChange={(event) => setActivationEmail(event.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            icon={<Mail size={16} />}
            placeholder="name@example.com"
            hint={emailEnabled ? 'We will send a 6-digit code to this email to check it is yours.' : 'Lets you sign in with your email and reset your password later.'}
          />
          {options && !emailEnabled && (
            <Alert tone="info"><span className="font-bold text-ink">Email is not set up on this site,</span> so there is no email code to wait for. Your access code is enough to activate your account.</Alert>
          )}
          {errorBox}
          <PrimaryButton busy={busy} busyLabel="Checking…" icon={<ArrowRight size={17} aria-hidden="true" />}>Continue</PrimaryButton>
        </form>
        <p className="mt-5 text-center text-[12px] leading-relaxed text-ink-3">No code yet? Ask your site administrator or safety in-charge.</p>
      </>
    )
  } else if (view === 'activate-verify') {
    content = (
      <>
        <ViewHeader headingRef={headingRef} onBack={() => setView('activate')} step={{ current: 2, total: 3 }} title="Check your email" description={<>We sent a 6-digit code to <span className="font-bold text-ink">{activation?.emailHint || activationEmail}</span>. It works for {codeMinutes} minutes.</>} />
        {infoBox && <div className="mt-4">{infoBox}</div>}
        <form onSubmit={confirmEmail} className="mt-6 space-y-4" noValidate>
          <CodeField value={emailCode} onChange={setEmailCode} />
          {errorBox}
          <PrimaryButton busy={busy} busyLabel="Checking…" icon={<MailCheck size={17} aria-hidden="true" />}>Confirm email</PrimaryButton>
        </form>
        <p className="mt-5 text-center text-[12.5px] text-ink-2">
          No email?{' '}
          {resendWait > 0
            ? <span className="font-semibold text-ink-3">You can ask for a new code in {resendWait}s.</span>
            : <LinkButton onClick={() => beginActivation()} disabled={busy}>Send a new code</LinkButton>}
          {' · '}
          <LinkButton onClick={() => setView('activate')}>Use a different email</LinkButton>
        </p>
      </>
    )
  } else {
    content = (
      <>
        <ViewHeader
          headingRef={headingRef}
          onBack={() => setView(activation?.verification === 'email' ? 'activate-verify' : 'activate')}
          step={{ current: activationSteps, total: activationSteps }}
          title="Create your sign-in"
          description="Pick a username and a password. You will use them every time you sign in."
        />
        {activation && (
          <div className="mt-5 flex items-start gap-3 rounded-xl border border-gold-bright/30 bg-gold-soft/60 px-3.5 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface text-gold" aria-hidden="true"><ShieldCheck size={17} /></span>
            <div className="min-w-0 text-[12.5px] leading-relaxed text-ink-2">
              <div className="font-bold text-ink">Welcome, {activation.name}</div>
              You are joining as <span className="font-bold text-ink">{activation.accessLabel}</span> for {activation.projects.join(', ')}.
              {activation.verification === 'none' && activation.emailHint && <> Your email: {activation.emailHint}.</>}
            </div>
          </div>
        )}
        <form onSubmit={createAccount} className="mt-5 space-y-4" noValidate>
          <Field
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value.toLowerCase().replace(/\s+/g, ''))}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            icon={<UserRound size={16} />}
            hint={activation?.emailHint ? 'Letters, numbers, dots or dashes. You can also sign in with your email.' : 'Letters, numbers, dots or dashes. No spaces.'}
          />
          <PasswordField label="Password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" />
          <PasswordField label="Type the password again" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" />
          <PasswordChecklist password={newPassword} confirm={confirmPassword} />
          {errorBox}
          <PrimaryButton busy={busy} busyLabel="Creating your account…" icon={<Check size={17} aria-hidden="true" />}>Create account and sign in</PrimaryButton>
        </form>
      </>
    )
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(480px,560px)] xl:grid-cols-[minmax(0,1.1fr)_minmax(520px,600px)]">
      {/* Brand panel (larger screens only) */}
      <aside className="relative hidden overflow-hidden bg-[#111a2c] text-[#F3F2FB] lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-14" style={{ backgroundImage: 'radial-gradient(90% 60% at 0% 0%, rgba(141,185,240,.22), transparent 60%), radial-gradient(70% 55% at 100% 100%, rgba(245,182,158,.18), transparent 60%), linear-gradient(160deg, #162139 0%, #0d1422 100%)' }}>
        <div className="pointer-events-none absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'linear-gradient(#ffffff 1px, transparent 1px), linear-gradient(90deg, #ffffff 1px, transparent 1px)', backgroundSize: '48px 48px' }} aria-hidden="true" />
        <ShieldMark size={560} className="pointer-events-none absolute -bottom-40 -right-36 opacity-[0.07]" />
        <BrandLockup light size={40} subtitle className="relative" />
        <div className="relative max-w-lg">
          <h1 className="font-display text-[44px] font-semibold leading-[1.05] tracking-[-0.035em] xl:text-[52px]">
            Every worker home safe, <span className="text-[#A9CCF7]">every day.</span>
          </h1>
        </div>
        <span aria-hidden="true" />
      </aside>

      {/* Form */}
      <main className="relative flex min-h-dvh flex-col px-5 py-6 sm:px-8 lg:min-h-0 lg:px-12">
        <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-40 lg:hidden" aria-hidden="true" />
        <div className="relative flex items-center justify-between gap-3">
          <BrandLockup size={34} subtitle className="lg:invisible" />
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            className="grid size-10 place-items-center rounded-xl border border-line bg-surface/80 text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
            aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
        <div className="relative flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-[420px]">
            <div className="rounded-[1.4rem] border border-line bg-surface p-6 shadow-[var(--shadow-pop)] sm:p-8">
              {content}
            </div>
            <p className="mt-5 text-center text-[11.5px] leading-relaxed text-ink-3">Trouble signing in? Your site administrator can help.</p>
          </div>
        </div>
      </main>
    </div>
  )
}
