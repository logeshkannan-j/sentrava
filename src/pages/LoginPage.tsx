import {
  ArrowRight, Eye, EyeOff, HardHat, KeyRound, Layers, Loader2, LockKeyhole, MessageCircle, ShieldCheck, Sparkles, UserRound,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { authLogin, getDemoAccounts } from '../lib/api'
import type { DemoAccount, LoginResponse } from '../lib/types'
import { BrandLockup, ShieldMark } from '../components/brand/Logo'

const HIGHLIGHTS = [
  { icon: HardHat, title: 'PPE & material requests, raised by safety staff', text: 'Safety officers and managers can raise PPE or material requests, track stock and escalate what the site needs.' },
  { icon: Layers, title: 'Every safety register, validated and auditable', text: 'Permits to work, risk assessments, inspections, observations, incidents, corrective actions and workforce records in one place.' },
  { icon: Sparkles, title: 'Biggie — your site safety companion', text: 'Ask questions grounded in live records in English, Tamil or Tanglish. Every answer respects your role and project scope.' },
  { icon: MessageCircle, title: 'WhatsApp that answers from live data', text: 'Authorised staff receive record notifications and can ask register questions or submit records by WhatsApp.' },
]

export function LoginPage({ onLoggedIn, onDismiss, authRequired, notice }: {
  onLoggedIn: (result: LoginResponse) => void
  onDismiss?: () => void
  authRequired: boolean
  notice?: string | null
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Sample accounts, listed only when the server runs as a public demo (SENTRAVA_DEMO_SIGN_IN=true).
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([])

  useEffect(() => {
    const controller = new AbortController()
    getDemoAccounts(controller.signal)
      .then((result) => { if (result.visible && result.signIn) setDemoAccounts(result.accounts) })
      .catch(() => { /* the demo list is optional */ })
    return () => controller.abort()
  }, [])

  const chooseDemoAccount = (account: DemoAccount) => {
    setUsername(account.username)
    setPassword(account.password)
    setError(null)
  }
  const sharedDemoPassword = demoAccounts.length > 0 && demoAccounts.every((account) => account.password === demoAccounts[0].password)
    ? demoAccounts[0].password
    : null

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const cleanName = username.trim()
    if (!cleanName || !password) { setError('Enter your username and password.'); return }
    setError(null)
    setSubmitting(true)
    try {
      const result = await authLogin(cleanName, password)
      onLoggedIn(result)
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative min-h-dvh overflow-hidden bg-canvas text-ink">
      <div className="pointer-events-none absolute inset-0 blueprint-grid opacity-50" />
      <div className="pointer-events-none absolute -left-32 top-1/4 size-[560px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(141,185,240,.38), transparent 62%)' }} />
      <div className="pointer-events-none absolute -right-24 bottom-0 size-[520px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(245,182,158,.34), transparent 64%)' }} />
      <div className="pointer-events-none absolute right-1/3 top-10 size-[360px] rounded-full" style={{ background: 'radial-gradient(circle, rgba(233,232,248,.9), transparent 66%)' }} />

      <div className="relative mx-auto grid min-h-dvh w-full max-w-[1220px] items-center gap-8 px-5 py-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-14 lg:px-8">
        {/* Brand & story */}
        <section className="hidden min-w-0 lg:block">
          <BrandLockup size={44} subtitle />
          <div className="mt-9 inline-flex items-center gap-2 rounded-full border border-gold-bright/30 bg-gold-soft px-3 py-1 text-[10.5px] font-extrabold uppercase tracking-[0.18em] text-gold">
            <Sparkles size={12} /> Construction Safety &amp; EHS Intelligence
          </div>
          <h1 className="mt-5 max-w-xl font-display text-[38px] font-semibold leading-[1.08] tracking-[-0.035em] text-ink">
            A safety-first command centre for every team on site.
          </h1>
          <p className="mt-4 max-w-lg text-[13.5px] leading-relaxed text-ink-2">
            Sign in with your department account. SENTRAVA resolves your role, department and assigned projects on the server, then scopes every safety register, dashboard, notification and Biggie answer to what you are authorised to see.
          </p>
          <div className="mt-9 space-y-4">
            {HIGHLIGHTS.map((item) => {
              const Icon = item.icon
              return (
                <div key={item.title} className="flex items-start gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-gold-bright/25 bg-surface/70 text-gold shadow-[var(--shadow-card)] backdrop-blur"><Icon size={18} /></span>
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold text-ink">{item.title}</div>
                    <div className="mt-0.5 max-w-md text-[12px] leading-relaxed text-ink-2">{item.text}</div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="mt-10 flex flex-wrap items-center gap-2 text-[10.5px] font-semibold text-ink-2">
            <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 backdrop-blur">76 safety-first registers</span>
            <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 backdrop-blur">Server-enforced RBAC</span>
            <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 backdrop-blur">Local SQLite workspace</span>
            <span className="rounded-lg border border-line bg-surface/70 px-2.5 py-1 backdrop-blur">Biggie companion</span>
          </div>
        </section>

        {/* Sign-in card */}
        <section className="mx-auto w-full max-w-[470px]">
          <div className="mb-6 flex justify-center lg:hidden"><BrandLockup size={38} subtitle /></div>
          <div className="rounded-[1.6rem] border border-line bg-surface/95 p-6 shadow-[var(--shadow-pop)] backdrop-blur sm:p-7">
            <div className="flex items-start gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-gold-bright/25 bg-gold-soft text-gold"><LockKeyhole size={20} /></span>
              <div className="min-w-0">
                <h2 className="font-display text-[21px] font-semibold tracking-tight text-ink">Sign in to SENTRAVA</h2>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-2">Use your department account. Sessions are stored in an HttpOnly cookie and expire automatically.</p>
              </div>
            </div>

            {notice && (
              <div className="mt-4 rounded-xl border border-gold-bright/30 bg-gold-soft px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink-2" role="status">{notice}</div>
            )}

            <form onSubmit={(event) => { void onSubmit(event) }} className="mt-5 space-y-3.5" noValidate>
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Username</span>
                <span className="relative block">
                  <UserRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                  <input
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="Enter your username"
                    className="h-11 w-full rounded-xl border border-line bg-input pl-9 pr-3 text-[13px] font-medium text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-gold-bright/70 focus:ring-2 focus:ring-[var(--gold-ring)]"
                    aria-label="Username"
                  />
                </span>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-3">Password</span>
                <span className="relative block">
                  <KeyRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                  <input
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    className="h-11 w-full rounded-xl border border-line bg-input pl-9 pr-11 text-[13px] font-medium text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-gold-bright/70 focus:ring-2 focus:ring-[var(--gold-ring)]"
                    aria-label="Password"
                  />
                  <button type="button" onClick={() => setShowPassword((current) => !current)} className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink" aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </span>
              </label>

              {error && (
                <div className="rounded-xl border border-critical/30 bg-critical-soft px-3.5 py-2.5 text-[12px] leading-relaxed text-critical" role="alert">{error}</div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[linear-gradient(120deg,#8DB9F0,#F5B69E)] px-4 text-[13.5px] font-extrabold text-[#13213A] shadow-[0_12px_26px_-14px_rgba(47,101,157,.75)] transition-all hover:brightness-[1.04] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60"
              >
                {submitting ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                {submitting ? 'Signing in…' : 'Sign in securely'}
                {!submitting && <ArrowRight size={15} />}
              </button>
            </form>

            {demoAccounts.length > 0 && (
              <div className="mt-5 rounded-xl border border-gold-bright/30 bg-gold-soft/60 p-3.5">
                <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-gold"><Sparkles size={12} /> Demo accounts</div>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-2">
                  Try SENTRAVA with sample data, which resets automatically. Pick an account to fill in the form
                  {sharedDemoPassword ? <>; the password for every account is <span className="font-mono font-semibold text-ink">{sharedDemoPassword}</span>.</> : '.'}
                </p>
                <div className="mt-2.5 grid max-h-[196px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {demoAccounts.map((account) => (
                    <button
                      key={account.username}
                      type="button"
                      onClick={() => chooseDemoAccount(account)}
                      aria-label={`Use the demo account of ${account.displayName}, ${account.roleLabel}`}
                      className={`min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors ${username === account.username ? 'border-gold-bright/70 bg-surface ring-2 ring-[var(--gold-ring)]' : 'border-line bg-surface/80 hover:border-gold-bright/60 hover:bg-surface'}`}
                    >
                      <span className="block truncate text-[11.5px] font-bold text-ink">{account.displayName}</span>
                      <span className="block truncate text-[10.5px] text-ink-2">{account.roleLabel}</span>
                      <span className="block truncate font-mono text-[10px] text-ink-3">{account.username}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!authRequired && onDismiss && (
              <button type="button" onClick={onDismiss} className="mt-3 w-full rounded-xl border border-line px-3 py-2 text-[11.5px] font-semibold text-ink-2 transition-colors hover:border-ink-3/40 hover:text-ink">
                Continue without signing in (local developer mode)
              </button>
            )}

            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-line-soft bg-surface-2/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-2">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-success" />
              <span>Accounts are provisioned by your organization administrator. Role, department and project scope are checked on every request.</span>
            </div>
          </div>
          <p className="mt-4 flex items-center justify-center gap-2 text-center text-[10.5px] text-ink-3">
            <ShieldMark size={14} /> SENTRAVA · Your Site. Your Team. Your Intelligence.
          </p>
        </section>
      </div>
    </div>
  )
}
