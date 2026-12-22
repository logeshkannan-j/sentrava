import qrcode from 'qrcode-generator'
import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { cn, formatDate } from '../../lib/utils'
import { ShieldMark } from './Logo'
import { WorkerPortrait } from './WorkerPortrait'

export interface IdCardData {
  name: string
  code: string
  role: string
  contractor: string
  project: string
  bloodGroup?: string
  validUntil?: string
  issued?: string
  idNumber?: string
  phone?: string
  emergency?: string
  photoUrl?: string
  status?: string
  site?: string
  nationality?: string
  /** Text of the card's QR: the check address that any phone camera opens. Without it a placeholder is shown. */
  qrValue?: string
  /** Card number for this worker (1 for the first card, 2 after one re-issue, …). */
  issueNo?: number
}

/** valid: cleared for site; provisional: not cleared yet; blocked: suspended or rejected. */
export type IdCardState = 'valid' | 'provisional' | 'blocked'
export type IdCardTone = 'dark' | 'light'

export interface IdCardProps {
  data: IdCardData
  className?: string
  style?: CSSProperties
  tone?: IdCardTone
  state?: IdCardState
  /** Live status line for on-screen cards. Printed cards leave it out: the QR check shows the live status. */
  showStatus?: boolean
}

// The card is a printed object. Its colours are fixed here and never follow the app's light or dark theme.
// It is the real version of the pass on the sign-in page: an asphalt band with the logo, one yellow rule, then the details.
const BRAND = '#FFC61A'
const BAND_INK = '#F4F5F3'
const BAND_MUTED = '#BBC0C6'
const CARD_FONT = '"Sofia Sans Semi Condensed Variable", "Segoe UI", system-ui, sans-serif'
const DISPLAY_FONT = '"Sofia Sans Condensed Variable", "Sofia Sans Semi Condensed Variable", "Segoe UI", sans-serif'

const PALETTES = {
  dark: {
    face: '#1F2327', band: '#0C0E10', ink: '#F4F5F3', text: '#DDE0DC', muted: '#A3A9B0', line: '#3B424A', foot: '#16191D',
    photo: '#2A2F35', photoInk: '#7C848D', signBar: '#2A0B08',
    sign: { valid: '#5CCB95', provisional: '#FFC61A', blocked: '#FF8F85' },
  },
  light: {
    face: '#FFFFFF', band: '#16191D', ink: '#16191D', text: '#2B3138', muted: '#5F6770', line: '#CFD4CE', foot: '#F1F3F0',
    photo: '#E9ECE8', photoInk: '#8A9189', signBar: '#FFFFFF',
    sign: { valid: '#19754A', provisional: '#8A5A00', blocked: '#B3261E' },
  },
} as const

/** Worker statuses that the gate accepts. */
const CLEARED_STATUSES = new Set(['Active', 'Inside', 'Outside'])

/** Card state from the worker status: cleared, not cleared yet, or blocked. */
export function cardStateForStatus(status?: string): IdCardState {
  if (!status || CLEARED_STATUSES.has(status)) return 'valid'
  return /suspended|rejected|blocked/i.test(status) ? 'blocked' : 'provisional'
}

/** Payload of the QR printed on cards before card codes existed. The gate still accepts it. */
export function qrPayload(code: string): string {
  return `SENTRAVA:WORKER:${code}`
}

/** Crisp, scalable QR drawn as one SVG path (prints sharply at any size). */
export function CardQr({ value, label, margin = 2, className, size }: { value: string; label: string; margin?: number; className?: string; size?: string }) {
  const drawing = useMemo(() => {
    try {
      const qr = qrcode(0, 'M')
      qr.addData(value)
      qr.make()
      const count = qr.getModuleCount()
      let path = ''
      for (let row = 0; row < count; row += 1) {
        let run = 0
        for (let column = 0; column <= count; column += 1) {
          if (column < count && qr.isDark(row, column)) { run += 1; continue }
          if (run) path += `M${column - run + margin} ${row + margin}h${run}v1h-${run}z`
          run = 0
        }
      }
      return { size: count + margin * 2, path }
    } catch {
      return null
    }
  }, [value, margin])
  if (!drawing) return null
  return (
    <svg viewBox={`0 0 ${drawing.size} ${drawing.size}`} className={cn('block', className)} style={size ? { width: size, height: size } : undefined} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={drawing.size} height={drawing.size} fill="#FFFFFF" />
      <path d={drawing.path} fill="#0C0E10" />
    </svg>
  )
}

/** The same sign shapes as the rest of the app (square: go, triangle: caution, octagon with a bar: stop), in fixed print colours. */
function CardSign({ state, tone, size }: { state: IdCardState; tone: IdCardTone; size: string }) {
  const palette = PALETTES[tone]
  return (
    <svg viewBox="0 0 10 10" style={{ width: size, height: size, flex: 'none' }} fill={palette.sign[state]} aria-hidden="true">
      {state === 'valid' && <rect x="1" y="1" width="8" height="8" rx="1" />}
      {state === 'provisional' && <path d="M5 .8 9.6 9H.4z" />}
      {state === 'blocked' && <><path d="M3.1.5h3.8l2.6 2.6v3.8L6.9 9.5H3.1L.5 6.9V3.1z" /><rect x="2.3" y="4.2" width="5.4" height="1.6" fill={palette.signBar} /></>}
    </svg>
  )
}

const STATE_LABEL: Record<IdCardState, string> = { valid: 'Cleared for site', provisional: 'Not cleared yet', blocked: 'Blocked' }

/** A card face that scales as one piece: every size is a share of the card width (85.6 mm when printed). */
function CardFace({ children, className, style, tone, label }: { children: ReactNode; className?: string; style?: CSSProperties; tone: IdCardTone; label: string }) {
  const palette = PALETTES[tone]
  return (
    <div className={cn('id-card w-full', className)} style={{ containerType: 'inline-size' }}>
      <div
        className="relative isolate flex aspect-[85.6/54] w-full flex-col overflow-hidden"
        style={{ borderRadius: '4.2cqw', background: palette.face, fontFamily: CARD_FONT, boxShadow: `0 0 0 1px ${palette.line}`, WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact', ...style }}
        role="img"
        aria-label={label}
      >
        {children}
      </div>
    </div>
  )
}

/** The asphalt band across the top of both faces, closed by the one yellow rule. */
function CardBand({ tone, children, padding }: { tone: IdCardTone; children: ReactNode; padding: string }) {
  return (
    <>
      <div className="relative flex shrink-0 items-center justify-between" style={{ padding, gap: '3cqw', background: PALETTES[tone].band }}>{children}</div>
      <div className="shrink-0" style={{ height: '1.1cqw', background: BRAND }} />
    </>
  )
}

/** Stamped across a card that must not be used at the gate. */
function Stamp({ state, tone }: { state: IdCardState; tone: IdCardTone }) {
  if (state === 'valid') return null
  const palette = PALETTES[tone]
  return (
    <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center" aria-hidden="true">
      <span
        className="flex -rotate-[8deg] items-center whitespace-nowrap"
        style={{ gap: '1.4cqw', fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: '4.2cqw', lineHeight: 1, padding: '1.5cqw 3cqw', borderRadius: '1cqw', border: `0.55cqw solid ${palette.sign[state]}`, color: palette.ink, background: palette.face }}
      >
        <CardSign state={state} tone={tone} size="3.8cqw" />
        {state === 'blocked' ? 'Blocked. Do not use' : 'Not valid for site access'}
      </span>
    </div>
  )
}

function QrSlot({ value, label, size, caption, tone }: { value?: string; label: string; size: string; caption?: ReactNode; tone: IdCardTone }) {
  const palette = PALETTES[tone]
  return (
    <div className="flex flex-col items-center" style={{ gap: '1.1cqw' }}>
      <div style={{ background: '#FFFFFF', padding: '0.8cqw', borderRadius: '1.2cqw', boxShadow: tone === 'light' ? `0 0 0 0.25cqw ${palette.line}` : undefined }}>
        {value ? (
          <CardQr value={value} label={label} size={size} margin={2} />
        ) : (
          <div className="grid place-items-center text-center" style={{ width: size, height: size, color: '#5F6770', fontSize: '2cqw', fontWeight: 600, lineHeight: 1.25, border: '0.3cqw dashed #8A9189', borderRadius: '0.8cqw', padding: '1cqw' }}>
            The QR is added when the card is issued
          </div>
        )}
      </div>
      {caption}
    </div>
  )
}

export function IdCardFront({ data, className, style, tone = 'dark', state, showStatus = true }: IdCardProps) {
  const palette = PALETTES[tone]
  const cardState = state ?? cardStateForStatus(data.status)
  const label: CSSProperties = { fontSize: '2.15cqw', fontWeight: 600, color: palette.muted, lineHeight: 1.2 }
  const value: CSSProperties = { fontSize: '2.85cqw', fontWeight: 700, color: palette.ink, lineHeight: 1.15 }
  return (
    <CardFace className={className} style={style} tone={tone} label={`ID card for ${data.name}, card number ${data.code}${cardState === 'valid' ? '' : `. ${STATE_LABEL[cardState]}`}`}>
      <CardBand tone={tone} padding="2.5cqw 4.6cqw">
        <div className="flex min-w-0 items-center" style={{ gap: '1.9cqw' }}>
          <ShieldMark size={24} className="size-[6.8cqw]!" />
          <div className="leading-none">
            <div style={{ fontFamily: DISPLAY_FONT, fontWeight: 700, letterSpacing: '0.2em', fontSize: '3.6cqw', color: BAND_INK }}>SENTRAVA</div>
            <div style={{ fontSize: '2.1cqw', fontWeight: 600, color: BAND_MUTED, marginTop: '0.8cqw' }}>Worker ID card</div>
          </div>
        </div>
        <div className="min-w-0 text-right leading-none">
          <div className="truncate" style={{ fontFamily: DISPLAY_FONT, fontSize: '3cqw', fontWeight: 700, color: BAND_INK, maxWidth: '46cqw' }}>{data.project || 'Site access'}</div>
          {data.site && <div className="truncate" style={{ fontSize: '2.1cqw', fontWeight: 600, color: BAND_MUTED, marginTop: '0.8cqw', maxWidth: '46cqw' }}>{data.site}</div>}
        </div>
      </CardBand>

      {/* Photo, details, QR */}
      <div className="relative flex min-h-0 flex-1 items-center" style={{ padding: '2.6cqw 4.6cqw', gap: '3.6cqw' }}>
        <div className="shrink-0" style={{ width: '22.5cqw' }}>
          <div className="aspect-[4/5] w-full overflow-hidden" style={{ borderRadius: '1.4cqw', boxShadow: `0 0 0 0.3cqw ${palette.line}`, background: palette.photo }}>
            <WorkerPortrait name={data.name} code={data.code} photoUrl={data.photoUrl} rounded="lg" className="h-full w-full rounded-none" style={{ background: palette.photo, color: palette.photoInk }} />
          </div>
          {showStatus && (
            <div className="flex items-center justify-center whitespace-nowrap" style={{ gap: '1cqw', marginTop: '1.6cqw', fontSize: '2.3cqw', fontWeight: 700, color: palette.ink, lineHeight: 1 }}>
              <CardSign state={cardState} tone={tone} size="2.3cqw" />
              {STATE_LABEL[cardState]}
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <div style={{ fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: '5cqw', lineHeight: 1.04, color: palette.ink, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{data.name}</div>
          <div className="truncate" style={{ marginTop: '0.9cqw', fontSize: '2.9cqw', fontWeight: 600, color: palette.text, lineHeight: 1.15 }}>{data.role || 'General worker'}</div>
          <div className="grid" style={{ marginTop: '2.2cqw', gridTemplateColumns: 'auto 1fr', columnGap: '2.2cqw', rowGap: '1.1cqw', alignItems: 'baseline' }}>
            <span style={label}>Company</span>
            <span className="truncate" style={value}>{data.contractor || 'Not recorded'}</span>
            <span style={label}>Card no.</span>
            <span className="truncate" style={{ ...value, fontVariantNumeric: 'tabular-nums' }}>{data.code}{data.issueNo && data.issueNo > 1 ? ` (card ${data.issueNo})` : ''}</span>
            <span style={label}>Valid until</span>
            <span className="truncate" style={value}>{data.validUntil ? formatDate(data.validUntil) : 'Project exit'}</span>
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-center justify-center" style={{ width: '18cqw' }}>
          <QrSlot value={data.qrValue} label={`QR code to check the ID card of ${data.name}`} size="16cqw" tone={tone} caption={<div className="text-center leading-none" style={{ fontSize: '2.1cqw', fontWeight: 600, color: palette.muted }}>Scan to check</div>} />
        </div>
      </div>

      {/* Footer */}
      <div className="relative flex shrink-0 items-center justify-between" style={{ padding: '1.6cqw 4.6cqw', gap: '2cqw', background: palette.foot, borderTop: `0.25cqw solid ${palette.line}` }}>
        <span className="truncate" style={{ fontSize: '2.3cqw', fontWeight: 600, color: palette.text }}>{data.bloodGroup ? <>Blood group <span style={{ color: palette.ink, fontWeight: 800 }}>{data.bloodGroup}</span></> : 'Wear this card at all times on site'}</span>
        <span className="shrink-0" style={{ fontSize: '2.1cqw', fontWeight: 600, color: palette.muted, fontVariantNumeric: 'tabular-nums' }}>{data.issued ? `Issued ${formatDate(data.issued)}` : ''}</span>
      </div>
      <Stamp state={cardState} tone={tone} />
    </CardFace>
  )
}

export function IdCardBack({ data, className, style, tone = 'dark', state }: IdCardProps) {
  const palette = PALETTES[tone]
  const cardState = state ?? cardStateForStatus(data.status)
  const label: CSSProperties = { fontSize: '2.15cqw', fontWeight: 600, color: palette.muted, lineHeight: 1.2 }
  const rules = [
    'Wear this card where it can be seen at all times on site.',
    'Valid only for the project and dates on the front.',
    'Follow the site induction, PPE and permit rules.',
    'Report a lost card to the safety office at once.',
  ]
  return (
    <CardFace className={className} style={style} tone={tone} label={`Back of the ID card for ${data.name}`}>
      <CardBand tone={tone} padding="2.2cqw 4.6cqw">
        <div style={{ fontFamily: DISPLAY_FONT, fontSize: '3.2cqw', fontWeight: 700, color: BAND_INK, lineHeight: 1.1 }}>Conditions of site access</div>
        <div className="min-w-0 truncate text-right" style={{ fontSize: '2.1cqw', fontWeight: 600, color: BAND_MUTED, maxWidth: '42cqw' }}>{data.project}</div>
      </CardBand>

      <div className="relative flex min-h-0 flex-1" style={{ padding: '3cqw 4.6cqw 1.6cqw', gap: '4cqw' }}>
        <div className="flex min-w-0 flex-1 flex-col">
          <ul className="m-0 list-none p-0" style={{ display: 'grid', rowGap: '1.1cqw' }}>
            {rules.map((rule) => (
              <li key={rule} className="flex" style={{ fontSize: '2.3cqw', lineHeight: 1.3, color: palette.text, fontWeight: 500, gap: '1.4cqw' }}>
                <span aria-hidden="true" className="shrink-0" style={{ width: '0.9cqw', height: '0.9cqw', marginTop: '1.05cqw', background: palette.muted }} />
                <span>{rule}</span>
              </li>
            ))}
          </ul>
          <div className="mt-auto grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '2.4cqw', paddingTop: '2cqw' }}>
            <div className="min-w-0">
              <div style={label}>In an emergency</div>
              <div className="truncate" style={{ fontSize: '2.5cqw', fontWeight: 700, color: palette.ink, marginTop: '0.5cqw' }}>{data.emergency || 'Site control room'}</div>
            </div>
            <div className="min-w-0">
              <div style={label}>If found</div>
              <div style={{ fontSize: '2.5cqw', fontWeight: 700, color: palette.ink, marginTop: '0.5cqw', lineHeight: 1.2 }}>Return to the site security gate</div>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-center" style={{ width: '29cqw' }}>
          <QrSlot
            value={data.qrValue}
            label={`QR code to check the ID card of ${data.name}`}
            size="26cqw"
            tone={tone}
            caption={(
              <div className="text-center">
                <div style={{ fontSize: '2.1cqw', fontWeight: 600, lineHeight: 1.25, color: palette.text }}>Scan with any phone camera to check this card</div>
                <div style={{ fontSize: '2.2cqw', fontWeight: 700, color: palette.muted, marginTop: '0.5cqw', fontVariantNumeric: 'tabular-nums' }}>{data.code}{data.issueNo ? `, card ${data.issueNo}` : ''}</div>
              </div>
            )}
          />
        </div>
      </div>
      <div className="relative flex shrink-0 items-center justify-between" style={{ padding: '1.4cqw 4.6cqw', gap: '2cqw', fontSize: '1.9cqw', fontWeight: 600, color: palette.muted, background: palette.foot, borderTop: `0.25cqw solid ${palette.line}` }}>
        <span>© 2026 SENTRAVA, Logesh Kannan</span>
        <span>Your site, your team</span>
      </div>
      <Stamp state={cardState} tone={tone} />
    </CardFace>
  )
}

export function IdCardPair({ data, className, tone, state }: { data: IdCardData; className?: string; tone?: IdCardTone; state?: IdCardState }) {
  return (
    <div className={cn('grid gap-4 lg:grid-cols-2', className)}>
      <IdCardFront data={data} tone={tone} state={state} />
      <IdCardBack data={data} tone={tone} state={state} />
    </div>
  )
}
