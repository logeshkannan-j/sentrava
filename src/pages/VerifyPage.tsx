// Public ID card check: what anyone sees after scanning a SENTRAVA ID card with a phone camera. No sign-in.
import {
  AlertTriangle, BadgeCheck, Ban, Building2, CalendarClock, CheckCircle2, Clock3, CreditCard, HardHat, HeartPulse, Loader2, MapPin, Moon,
  RefreshCw, SearchX, ShieldAlert, ShieldX, Sun, UserX, WifiOff,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ShieldMark } from '../components/brand/Logo'
import { WorkerPortrait } from '../components/brand/WorkerPortrait'
import { parseScannedCardCode, publicPhotoUrl, readCardFragment, verifyCard, type VerifyResponse, type VerifyStatus } from '../lib/id-cards'
import { cn } from '../lib/utils'

type Theme = 'light' | 'dark'
const THEME_KEY = 'sentrava.theme'

function initialTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_KEY)
    if (stored === 'dark' || stored === 'light') return stored
  } catch { /* storage blocked */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** Card code from "/verify/<code>" or "#verify/<code>". */
function codeFromLocation(location: Location): string {
  const fromPath = location.pathname.match(/\/verify\/([^/?#]+)/i)?.[1]
  const fromHash = location.hash.match(/^#\/?verify\/([^/?#&]+)/i)?.[1]
  const raw = decodeURIComponent(fromPath ?? fromHash ?? '')
  return parseScannedCardCode(`verify/${raw}`) || raw
}

const STATUS_VIEW: Record<VerifyStatus | 'error', { tone: 'success' | 'warning' | 'critical' | 'neutral'; title: string; icon: typeof CheckCircle2; body: (result?: VerifyResponse) => string }> = {
  valid: { tone: 'success', title: 'Valid ID card', icon: CheckCircle2, body: () => 'This worker is cleared to work on this site.' },
  expired: { tone: 'critical', title: 'Card expired', icon: CalendarClock, body: (result) => `This card expired${result?.card?.validUntil ? ` on ${longDate(result.card.validUntil)}` : ''}. The worker needs a new card from the safety office.` },
  blocked: { tone: 'critical', title: 'Card blocked', icon: Ban, body: () => 'The site safety team has stopped this card. Do not allow entry. Send the worker to the safety office.' },
  suspended: { tone: 'critical', title: 'Worker suspended', icon: ShieldX, body: () => 'This worker is not allowed on site right now. Send the worker to the safety office.' },
  pending: { tone: 'warning', title: 'Not cleared yet', icon: ShieldAlert, body: () => 'This worker has not finished the site checks and induction. Do not allow entry yet.' },
  replaced: { tone: 'critical', title: 'Old card — not valid', icon: UserX, body: (result) => `A newer card was issued${result?.endedOn ? ` on ${longDate(result.endedOn)}` : ''}. This card no longer works. Ask for the new card.` },
  not_found: { tone: 'critical', title: 'Card not found', icon: SearchX, body: () => 'This card is not in the site records. Do not allow entry. Send the person to the safety office.' },
  rate_limited: { tone: 'neutral', title: 'Too many checks', icon: Clock3, body: () => 'Too many cards were checked from this phone in a short time. Wait a minute and scan again.' },
  error: { tone: 'neutral', title: 'Could not check the card', icon: WifiOff, body: () => 'The site records could not be reached. Check the internet connection and try again.' },
}

const TONE_CLASS = {
  success: { banner: 'border-success/35 bg-success-soft', icon: 'bg-success text-white', title: 'text-success' },
  warning: { banner: 'border-warning/40 bg-warning-soft', icon: 'bg-warning text-white', title: 'text-warning' },
  critical: { banner: 'border-critical/35 bg-critical-soft', icon: 'bg-critical text-white', title: 'text-critical' },
  neutral: { banner: 'border-line bg-surface-2', icon: 'bg-ink-3 text-white', title: 'text-ink' },
}

function longDate(value: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
}

function checkedTime(value: string, timeZone: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timeZone || undefined }).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date)
  }
}

export function VerifyPage({ onReady }: { onReady?: () => void }) {
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const code = useMemo(() => codeFromLocation(window.location), [])
  const fragment = useMemo(() => readCardFragment(window.location.hash.replace(/^#\/?verify\/[^&]*&?/i, '')), [])
  const [result, setResult] = useState<VerifyResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0e1524' : '#f2f1fa')
  }, [theme])

  useEffect(() => {
    document.title = 'ID card check · SENTRAVA'
    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]')
    if (!robots) {
      robots = document.createElement('meta')
      robots.name = 'robots'
      document.head.appendChild(robots)
    }
    robots.content = 'noindex, nofollow, noarchive'
    document.querySelector('meta[name="description"]')?.setAttribute('content', 'SENTRAVA ID card check')
    onReady?.()
  }, [onReady])

  const check = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setFailed(false)
    try {
      const next = await verifyCard(code || 'none', signal)
      setResult(next)
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') return
      setFailed(true)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [code])

  useEffect(() => {
    const controller = new AbortController()
    void check(controller.signal)
    return () => controller.abort()
  }, [check])

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    try { window.localStorage.setItem(THEME_KEY, next) } catch { /* storage blocked */ }
  }

  const statusKey: VerifyStatus | 'error' = failed ? 'error' : result?.status ?? 'not_found'
  const view = STATUS_VIEW[statusKey]
  const tone = TONE_CLASS[view.tone]
  const StatusIcon = view.icon
  const card = result?.card
  const showFragment = !card && Boolean(fragment.name || fragment.cardNumber) && (statusKey === 'not_found' || statusKey === 'error' || statusKey === 'replaced')

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <div className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col px-4 pb-8 pt-[max(14px,env(safe-area-inset-top))] sm:px-6">
        <header className="flex items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-2.5">
            <ShieldMark size={34} />
            <div className="leading-none">
              <div className="font-display text-[17px] font-bold tracking-[0.2em] text-ink">SENTRA<span className="text-gold">VA</span></div>
              <div className="mt-1 text-[10.5px] font-bold uppercase tracking-[0.18em] text-ink-3">ID card check</div>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="grid size-10 place-items-center rounded-xl border border-line bg-surface text-ink-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-gold"
            aria-label={theme === 'dark' ? 'Use light colours' : 'Use dark colours'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </header>

        <main className="mt-3 flex-1 space-y-4" aria-busy={loading}>
          {loading && !result && !failed ? (
            <section className="surface flex items-center gap-3 p-5" role="status">
              <Loader2 size={22} className="animate-spin text-gold" />
              <div>
                <div className="text-[15px] font-bold text-ink">Checking the card…</div>
                <div className="mt-0.5 text-[12.5px] text-ink-2">Looking it up in the site records.</div>
              </div>
            </section>
          ) : (
            <section className={cn('rounded-2xl border-2 p-5', tone.banner)} role="status" aria-live="polite">
              <div className="flex items-start gap-3.5">
                <span className={cn('grid size-14 shrink-0 place-items-center rounded-2xl', tone.icon)}><StatusIcon size={30} strokeWidth={2.2} /></span>
                <div className="min-w-0">
                  <h1 className={cn('font-display text-[25px] font-bold leading-tight tracking-[-0.02em]', tone.title)}>{view.title}</h1>
                  <p className="mt-1 text-[14px] leading-snug text-ink">{view.body(result ?? undefined)}</p>
                </div>
              </div>
            </section>
          )}

          {card && (
            <section className="surface overflow-hidden" aria-label="Worker on this card">
              <div className="flex gap-4 p-4 sm:p-5">
                <WorkerPortrait name={card.name} code={card.cardNumber} photoUrl={card.photoUrl ? publicPhotoUrl(card.photoUrl) : undefined} className="aspect-[4/5] w-[104px] shrink-0 border border-line sm:w-[120px]" rounded="xl" />
                <div className="min-w-0 flex-1 self-center">
                  <div className="eyebrow">Worker</div>
                  <div className="mt-0.5 font-display text-[22px] font-bold leading-tight tracking-[-0.02em] text-ink [overflow-wrap:anywhere]">{card.name}</div>
                  {card.trade && <div className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-gold-bright/35 bg-gold-soft px-2 py-1 text-[12px] font-bold text-gold"><HardHat size={13} className="shrink-0" /><span className="truncate">{card.trade}</span></div>}
                  {!card.hasPhoto && <div className="mt-2 text-[11.5px] text-ink-3">No photo on file. Check the face against the printed card.</div>}
                </div>
              </div>
              <dl className="divide-y divide-line-soft border-t border-line-soft">
                <Detail icon={<Building2 size={16} />} label="Company / contractor" value={card.company || 'Not recorded'} />
                <Detail icon={<MapPin size={16} />} label="Project / site" value={[card.project, card.site].filter(Boolean).join(' · ') || 'Not recorded'} />
                <Detail icon={<CreditCard size={16} />} label="Card number" value={<span className="font-mono">{card.cardNumber}{card.issueNo > 1 ? ` · card ${card.issueNo}` : ''}</span>} />
                <Detail icon={<CalendarClock size={16} />} label="Valid until" value={card.validUntil ? longDate(card.validUntil) : 'Until the worker leaves the project'} highlight={statusKey === 'expired' ? 'critical' : undefined} />
                <Detail icon={<BadgeCheck size={16} />} label="Induction" value={card.inductionDate ? `Completed ${longDate(card.inductionDate)}` : 'Not recorded'} />
                <Detail icon={<HeartPulse size={16} />} label="Fitness for work" value={card.fitness ? `${card.fitness.label}${card.fitness.date ? ` · ${longDate(card.fitness.date)}` : ''}` : 'Not recorded'} />
              </dl>
            </section>
          )}

          {showFragment && (
            <section className="rounded-2xl border-2 border-dashed border-warning/45 bg-surface p-4" aria-label="Details printed on the card">
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warning" />
                <div>
                  <h2 className="text-[14px] font-bold text-ink">Details from the card, not checked against site records</h2>
                  <p className="mt-0.5 text-[12px] leading-snug text-ink-2">These were printed in the QR code. They only tell you what the card says.</p>
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
                {([['Name', fragment.name], ['Company', fragment.company], ['Trade', fragment.trade], ['Project', fragment.project], ['Card number', fragment.cardNumber], ['Valid until', fragment.validUntil ? longDate(fragment.validUntil) : undefined]] as const)
                  .filter(([, value]) => value)
                  .map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="font-semibold text-ink-3">{label}</dt>
                      <dd className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">{value}</dd>
                    </div>
                  ))}
              </dl>
            </section>
          )}

          {(result || failed) && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-1">
              <p className="text-[12.5px] text-ink-2">
                {result?.checkedAt ? <>Checked <time dateTime={result.checkedAt} className="font-semibold text-ink">{checkedTime(result.checkedAt, result.timezone)}</time></> : 'Not checked'}
              </p>
              <button
                type="button"
                onClick={() => { void check() }}
                disabled={loading}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-60"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />
                Check again
              </button>
            </div>
          )}
        </main>

        <footer className="mt-8 border-t border-line-soft pt-4 text-center text-[11.5px] leading-relaxed text-ink-3">
          <p>{result?.orgName ? `${result.orgName} · ` : ''}Site records checked by SENTRAVA.</p>
          <p className="mt-1">Only the details needed to check the card are shown. Phone numbers, ID numbers and addresses are never shown here.</p>
        </footer>
      </div>
    </div>
  )
}

function Detail({ icon, label, value, highlight }: { icon: ReactNode; label: string; value: ReactNode; highlight?: 'critical' }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-2">{icon}</span>
      <div className="min-w-0">
        <dt className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ink-3">{label}</dt>
        <dd className={cn('mt-0.5 text-[14.5px] font-semibold text-ink [overflow-wrap:anywhere]', highlight === 'critical' && 'text-critical')}>{value}</dd>
      </div>
    </div>
  )
}
