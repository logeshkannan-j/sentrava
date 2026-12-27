// Public ID card check: what anyone sees after scanning a SANTRA ID card with a phone camera. No sign-in.
// It answers one question at once: may this person be on site? The verdict comes first, as a safety sign.
import { Check, Clock, Loader2, WifiOff, X, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { BrandLockup } from '../components/brand/Logo'
import { SafetySign } from '../components/ui/kpi'
import { Button } from '../components/ui/primitives'
import { parseScannedCardCode, publicPhotoUrl, readCardFragment, verifyCard, type VerifyResponse, type VerifyStatus } from '../lib/id-cards'
import { cn, initials } from '../lib/utils'

type Theme = 'light' | 'dark'
const THEME_KEY = 'sentrava.theme'

/** The colours the person already chose in the app, or the phone's own setting. */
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

/*
 * The verdict, the way a safety sign gives it. The question has two answers, so there are two signs: a green
 * square with a tick when the person may be on site, and a red octagon with a cross for every "no" (not cleared
 * yet, expired, stopped, not found). A grey ring means the check itself could not be done. The title names the
 * answer; the one line under it says what to do.
 */
type VerdictTone = 'success' | 'critical' | 'neutral'
type StatusKey = VerifyStatus | 'error'

const STATUS_VIEW: Record<StatusKey, { tone: VerdictTone; icon: LucideIcon; title: string; body: (result?: VerifyResponse) => string }> = {
  valid: {
    tone: 'success', icon: Check, title: 'Cleared',
    body: (result) => (result?.card?.hasPhoto === false
      ? 'This person may work on this site. There is no photo on record, so compare the face with the printed card.'
      : 'This person may work on this site. Check that the face matches the photo.'),
  },
  pending: { tone: 'critical', icon: X, title: 'Not cleared', body: () => 'The site checks and induction are not finished. Do not allow entry.' },
  expired: {
    tone: 'critical', icon: X, title: 'Card expired',
    body: (result) => `This card expired${result?.card?.validUntil ? ` on ${longDate(result.card.validUntil)}` : ''}. Do not allow entry.`,
  },
  blocked: { tone: 'critical', icon: X, title: 'Card stopped', body: () => 'The site safety team stopped this card. Do not allow entry.' },
  suspended: { tone: 'critical', icon: X, title: 'Card stopped', body: () => 'This person is suspended. Do not allow entry.' },
  replaced: {
    tone: 'critical', icon: X, title: 'Card stopped',
    body: (result) => `A newer card replaced this one${result?.endedOn ? ` on ${longDate(result.endedOn)}` : ''}. Ask for the new card.`,
  },
  not_found: { tone: 'critical', icon: X, title: 'Card not found', body: () => 'This card is not in the site records. Do not allow entry.' },
  rate_limited: { tone: 'neutral', icon: Clock, title: 'Too many checks', body: () => 'Wait a minute, then check again.' },
  error: { tone: 'neutral', icon: WifiOff, title: 'Could not check', body: () => 'The site records did not answer. Check the internet connection, then check again.' },
}

const VERDICT_TILE: Record<VerdictTone, string> = {
  success: 'bg-tile-success',
  critical: 'bg-tile-critical',
  neutral: 'bg-tile-neutral',
}

/** The person's photo as a squared ID photo. With no photo it shows initials, never a made-up face. */
function CardPhoto({ name, url }: { name: string; url: string }) {
  const [failedUrl, setFailedUrl] = useState('')
  const frame = 'aspect-4/5 w-24 shrink-0 rounded-xl border border-line-strong'
  if (url && url !== failedUrl) {
    return <img src={url} alt={`Photo of ${name}`} className={cn(frame, 'object-cover')} draggable={false} onError={() => setFailedUrl(url)} />
  }
  return (
    <div className={cn(frame, 'grid place-items-center bg-surface-2')} role="img" aria-label={`No photo of ${name}`}>
      <span className="text-h2 font-bold text-ink-3">{initials(name)}</span>
    </div>
  )
}

/** One detail: its name on the left, what the site records say on the right. */
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.25rem_minmax(0,1fr)] gap-x-3 border-t border-line-soft py-2.5">
      <dt className="text-label text-ink-3">{label}</dt>
      <dd className="min-w-0 text-ui font-semibold leading-snug text-ink wrap-anywhere">{children}</dd>
    </div>
  )
}

export function VerifyPage({ onReady }: { onReady?: () => void }) {
  const [theme] = useState<Theme>(initialTheme)
  const code = useMemo(() => codeFromLocation(window.location), [])
  const fragment = useMemo(() => readCardFragment(window.location.hash.replace(/^#\/?verify\/[^&]*&?/i, '')), [])
  const [result, setResult] = useState<VerifyResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.style.colorScheme = theme
    // The phone's browser bar takes the colour of the page, whichever theme is on.
    const canvas = getComputedStyle(root).getPropertyValue('--canvas').trim()
    if (canvas) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas)
  }, [theme])

  useEffect(() => {
    document.title = 'SANTRA ID card check'
    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]')
    if (!robots) {
      robots = document.createElement('meta')
      robots.name = 'robots'
      document.head.appendChild(robots)
    }
    robots.content = 'noindex, nofollow, noarchive'
    document.querySelector('meta[name="description"]')?.setAttribute('content', 'SANTRA ID card check')
    onReady?.()
  }, [onReady])

  // Ask the site records. "Check again" asks once more by raising the attempt number.
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    verifyCard(code || 'none', controller.signal)
      .then((next) => { setResult(next); setFailed(false) })
      .catch((error: unknown) => { if ((error as Error)?.name !== 'AbortError') setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [code, attempt])

  const check = () => {
    setLoading(true)
    setAttempt((current) => current + 1)
  }

  const statusKey: StatusKey = failed ? 'error' : result?.status ?? 'not_found'
  const view = STATUS_VIEW[statusKey]
  const card = result?.card
  const firstCheck = loading && !result && !failed
  const retryFirst = view.tone === 'neutral'
  const showPrinted = !card && Boolean(fragment.name || fragment.cardNumber) && (statusKey === 'not_found' || statusKey === 'error' || statusKey === 'replaced')
  const printed = ([
    ['Name', fragment.name], ['Company', fragment.company], ['Trade', fragment.trade], ['Site', fragment.project],
    ['Card number', fragment.cardNumber], ['Valid until', fragment.validUntil ? longDate(fragment.validUntil) : undefined],
  ] as const).filter(([, value]) => value).map(([label, value]) => ({ label, value }))
  const site = card ? [card.project, card.site?.split(',')[0]?.trim()].filter(Boolean).join(', ') : ''
  const checkedAt = result?.checkedAt ? checkedTime(result.checkedAt, result.timezone) : ''

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <main className="mx-auto w-full max-w-[440px] px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))] sm:pt-10" aria-label="ID card check" aria-busy={loading}>
        {firstCheck ? (
          <section className="rounded-3xl bg-tile-neutral p-5 sm:p-6" role="status">
            <Loader2 size={56} strokeWidth={1.8} className="animate-spin text-ink-3" aria-hidden="true" />
            <h1 className="mt-4 font-display text-h1 font-bold leading-[1.05] text-ink">Checking the card…</h1>
          </section>
        ) : (
          <section className={cn('rounded-3xl p-5 sm:p-6', VERDICT_TILE[view.tone])} role="status" aria-live="polite">
            <SafetySign tone={view.tone} icon={view.icon} size={72} />
            <h1 className="mt-4 font-display text-d2 font-bold leading-none text-ink">{view.title}</h1>
            <p className="mt-2.5 text-lead leading-snug text-ink">{view.body(result ?? undefined)}</p>
            {retryFirst && (
              <Button variant="primary" size="lg" className="mt-4 h-12 w-full" onClick={check} loading={loading}>Check again</Button>
            )}
          </section>
        )}

        {card && (
          <>
            <section className="mt-5 flex items-center gap-4 px-1" aria-label="Person on this card">
              <CardPhoto name={card.name} url={card.photoUrl ? publicPhotoUrl(card.photoUrl) : ''} />
              <div className="min-w-0">
                <h2 className="text-h3 font-bold leading-tight text-ink wrap-anywhere">{card.name}</h2>
                {card.trade && <p className="mt-1 text-lead leading-snug text-ink-2 wrap-anywhere">{card.trade}</p>}
                {card.company && <p className="text-ui leading-snug text-ink-2 wrap-anywhere">{card.company}</p>}
              </div>
            </section>
            <dl className="mt-5 border-b border-line-soft px-1">
              {site && <Detail label="Site">{site}</Detail>}
              <Detail label="Valid until">{card.validUntil ? longDate(card.validUntil) : 'No end date'}</Detail>
              <Detail label="Card number"><span className="font-mono">{card.cardNumber}</span>{card.issueNo > 1 ? <span className="font-medium text-ink-2"> (card {card.issueNo})</span> : null}</Detail>
              {card.inductionDate && <Detail label="Induction">{longDate(card.inductionDate)}</Detail>}
              {card.fitness && <Detail label="Fitness for work">{card.fitness.label}{card.fitness.date ? `, ${longDate(card.fitness.date)}` : ''}</Detail>}
            </dl>
          </>
        )}

        {showPrinted && (
          <section className="mt-6 px-1" aria-label="Details printed on the card">
            <h2 className="pb-2 text-label font-semibold text-ink-2">Printed on this card (not checked)</h2>
            <dl className="border-b border-line-soft">
              {printed.map((item) => <Detail key={item.label} label={item.label}>{item.value}</Detail>)}
            </dl>
          </section>
        )}

        {(result || failed) && !retryFirst && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1">
            <p className="text-label text-ink-3">{checkedAt && <>Checked <time dateTime={result?.checkedAt}>{checkedAt}</time></>}</p>
            <Button variant="ghost" size="md" className="-mr-2 h-11" onClick={check} loading={loading}>Check again</Button>
          </div>
        )}

        <footer className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
          <BrandLockup size={22} animated={false} />
          {result?.orgName && <span className="text-meta text-ink-3">Site records of {result.orgName}</span>}
        </footer>
      </main>
    </div>
  )
}
