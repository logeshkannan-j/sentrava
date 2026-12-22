// Public ID card check: what anyone sees after scanning a SENTRAVA ID card with a phone camera. No sign-in.
// It has one job: say at a glance whether the card is good. The verdict comes first, with its sign shape.
import { Loader2, Moon, RefreshCw, Sun } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BrandLockup } from '../components/brand/Logo'
import { Button, SignMark } from '../components/ui/primitives'
import { DetailGrid } from '../components/ui/tabs'
import { parseScannedCardCode, publicPhotoUrl, readCardFragment, verifyCard, type VerifyResponse, type VerifyStatus } from '../lib/id-cards'
import { cn, initials } from '../lib/utils'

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
 * The verdict, the way a safety sign gives it: a green square for a good card, a red octagon for a card that is
 * not valid (blocked, suspended, replaced, unknown), an amber triangle for a card that is expired or not active
 * yet, and a grey ring when the check itself could not be done. One plain sentence says what to do.
 */
type VerdictTone = 'success' | 'warning' | 'critical' | 'neutral'

const STATUS_VIEW: Record<VerifyStatus | 'error', { tone: VerdictTone; title: string; body: (result?: VerifyResponse) => string }> = {
  valid: { tone: 'success', title: 'Valid ID card', body: () => 'This worker is cleared to work on this site.' },
  expired: { tone: 'warning', title: 'Card expired', body: (result) => `This card expired${result?.card?.validUntil ? ` on ${longDate(result.card.validUntil)}` : ''}, so the worker needs a new one from the safety office.` },
  pending: { tone: 'warning', title: 'Not cleared yet', body: () => 'This worker has not finished the site checks and induction, so do not allow entry yet.' },
  blocked: { tone: 'critical', title: 'Not valid', body: () => 'The site safety team has blocked this card, so do not allow entry.' },
  suspended: { tone: 'critical', title: 'Not valid', body: () => 'This worker is suspended, so do not allow entry.' },
  replaced: { tone: 'critical', title: 'Not valid', body: (result) => `A newer card replaced this one${result?.endedOn ? ` on ${longDate(result.endedOn)}` : ''}, so ask for the new card.` },
  not_found: { tone: 'critical', title: 'Not valid', body: () => 'This card is not in the site records, so do not allow entry.' },
  rate_limited: { tone: 'neutral', title: 'Too many checks', body: () => 'This phone has checked a lot of cards, so wait a minute and scan again.' },
  error: { tone: 'neutral', title: 'Not checked', body: () => 'The site records could not be reached, so check the internet connection and try again.' },
}

const VERDICT_BAND: Record<VerdictTone, string> = {
  success: 'bg-success-soft',
  warning: 'bg-warning-soft',
  critical: 'bg-critical-soft',
  neutral: 'bg-surface-2',
}

/** The worker's photo as a squared ID photo. With no photo it shows initials, never a made-up face. */
function CardPhoto({ name, url }: { name: string; url: string }) {
  const [failedUrl, setFailedUrl] = useState('')
  const frame = 'aspect-4/5 w-26 shrink-0 rounded-lg border border-line sm:w-30'
  if (url && url !== failedUrl) {
    return <img src={url} alt={`Photo of ${name}`} className={cn(frame, 'object-cover')} draggable={false} onError={() => setFailedUrl(url)} />
  }
  return (
    <div className={cn(frame, 'grid place-items-center bg-surface-3')} role="img" aria-label={`No photo of ${name}`}>
      <span className="font-display text-h2 font-bold text-ink-2">{initials(name)}</span>
    </div>
  )
}

export function VerifyPage({ onReady }: { onReady?: () => void }) {
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const code = useMemo(() => codeFromLocation(window.location), [])
  const fragment = useMemo(() => readCardFragment(window.location.hash.replace(/^#\/?verify\/[^&]*&?/i, '')), [])
  const [result, setResult] = useState<VerifyResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.style.colorScheme = theme
    // The phone's browser bar takes the colour of the page (the concrete token), whichever theme is on.
    const canvas = getComputedStyle(root).getPropertyValue('--canvas').trim()
    if (canvas) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas)
  }, [theme])

  useEffect(() => {
    document.title = 'SENTRAVA ID card check'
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
  const card = result?.card
  const showFragment = !card && Boolean(fragment.name || fragment.cardNumber) && (statusKey === 'not_found' || statusKey === 'error' || statusKey === 'replaced')
  const firstCheck = loading && !result && !failed
  const printed = ([
    ['Name', fragment.name], ['Contractor', fragment.company], ['Trade', fragment.trade], ['Site', fragment.project],
    ['Card number', fragment.cardNumber], ['Valid until', fragment.validUntil ? longDate(fragment.validUntil) : undefined],
  ] as const).filter(([, value]) => value).map(([label, value]) => ({ label, value }))

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <div className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col px-4 pb-6 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
        <header className="pb-4">
          <BrandLockup size={28} animated={false} />
        </header>

        <main className="flex-1" aria-busy={loading}>
          <div className="surface overflow-hidden">
            {firstCheck ? (
              <section className="flex items-center gap-4 bg-surface-2 p-5" role="status">
                <Loader2 size={40} className="shrink-0 animate-spin text-ink-3" aria-hidden="true" />
                <div className="min-w-0">
                  <h1 className="font-display text-h2 font-bold leading-[1.05] text-ink">Checking the card…</h1>
                  <p className="mt-1.5 text-lead leading-snug text-ink-2">Looking it up in the site records.</p>
                </div>
              </section>
            ) : (
              <section className={cn('flex items-start gap-4 p-5', VERDICT_BAND[view.tone])} role="status" aria-live="polite">
                <SignMark tone={view.tone} size={52} className="mt-0.5" />
                <div className="min-w-0">
                  <h1 className="font-display text-h1 font-bold leading-[1.05] text-ink">{view.title}</h1>
                  <p className="mt-1.5 text-lead leading-snug text-ink">{view.body(result ?? undefined)}</p>
                </div>
              </section>
            )}

            {card && (
              <section className="border-t border-line p-5" aria-label="Worker on this card">
                <div className="flex gap-4">
                  <CardPhoto name={card.name} url={card.photoUrl ? publicPhotoUrl(card.photoUrl) : ''} />
                  <div className="min-w-0 flex-1 self-center">
                    <h2 className="font-display text-h3 font-bold leading-[1.1] text-ink wrap-anywhere sm:text-h2">{card.name}</h2>
                    {card.trade && <p className="mt-1 text-lead leading-snug text-ink-2 wrap-anywhere">{card.trade}</p>}
                    {!card.hasPhoto && <p className="mt-2 text-label leading-snug text-ink-3">No photo on file. Check the face against the printed card.</p>}
                  </div>
                </div>
                <div className="mt-5 grid gap-y-4 border-t border-line-soft pt-5">
                  <DetailGrid
                    items={[
                      { label: 'Contractor', value: card.company || 'Not recorded' },
                      { label: 'Site', value: [card.project, card.site].filter(Boolean).join(', ') || 'Not recorded' },
                    ]}
                  />
                  <DetailGrid
                    className="grid-cols-2"
                    items={[
                      {
                        label: 'Valid until',
                        value: card.validUntil
                          ? <span className="inline-flex items-center gap-1.5">{statusKey === 'expired' && <SignMark tone="warning" size={12} />}{longDate(card.validUntil)}</span>
                          : 'Until the worker leaves the project',
                      },
                      { label: 'Card number', value: <span className="font-mono">{card.cardNumber}{card.issueNo > 1 ? ` (card ${card.issueNo})` : ''}</span> },
                      { label: 'Induction', value: card.inductionDate ? `Completed ${longDate(card.inductionDate)}` : 'Not recorded' },
                      { label: 'Fitness for work', value: card.fitness ? `${card.fitness.label}${card.fitness.date ? `, ${longDate(card.fitness.date)}` : ''}` : 'Not recorded' },
                    ]}
                  />
                </div>
              </section>
            )}

            {showFragment && (
              <section className="border-t border-line p-5" aria-label="Details printed on the card">
                <h2 className="flex items-start gap-2 font-display text-sub font-semibold leading-tight text-ink">
                  <SignMark tone="warning" size={14} className="mt-1" />
                  Printed on the card, not checked
                </h2>
                <p className="mt-1.5 text-ui leading-snug text-ink-2">These details come from the QR code. They only tell you what the card says, not what the site records say.</p>
                <DetailGrid className="mt-4 grid-cols-2" items={printed} />
              </section>
            )}
          </div>

          {(result || failed) && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-ui text-ink-2">
                {result?.checkedAt && <>{failed ? 'Last checked' : 'Checked'} <time dateTime={result.checkedAt} className="font-semibold text-ink">{checkedTime(result.checkedAt, result.timezone)}</time></>}
              </p>
              <Button onClick={() => { void check() }} loading={loading} icon={<RefreshCw size={16} aria-hidden="true" />}>Check again</Button>
            </div>
          )}
        </main>

        <footer className="mt-8 border-t border-line pt-4 text-label leading-relaxed text-ink-3">
          <p>{result?.orgName ? `SENTRAVA checks ID cards against the site records of ${result.orgName}.` : 'SENTRAVA checks ID cards against the site records.'}</p>
          <p className="mt-1">Only the details needed to check a card are shown. Phone numbers, ID numbers and addresses are never shown here.</p>
          <Button variant="ghost" className="-ml-2 mt-2 px-2" onClick={toggleTheme} icon={theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}>
            {theme === 'dark' ? 'Use light colours' : 'Use dark colours'}
          </Button>
        </footer>
      </div>
    </div>
  )
}
