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

const ACCENT = '#8DB9F0'
const OBSIDIAN = '#0B111C'
const CARD_FONT = '"Manrope Variable", "Segoe UI", system-ui, sans-serif'
const DISPLAY_FONT = '"Space Grotesk Variable", "Manrope Variable", "Segoe UI", sans-serif'
const MONO_FONT = '"JetBrains Mono Variable", ui-monospace, Consolas, monospace'

const PALETTES = {
  dark: {
    face: 'linear-gradient(138deg, #17243A 0%, #0E1624 46%, #090E17 100%)', back: 'linear-gradient(150deg, #16233A 0%, #0C131F 52%, #090E17 100%)',
    ink: '#FDFEFF', text: '#DCE4EF', muted: '#93A2B8', accent: ACCENT, line: 'rgba(255,255,255,.13)', band: 'rgba(0,0,0,.3)',
    photo: '#16243A', chip: 'rgba(141,185,240,.16)', chipLine: 'rgba(141,185,240,.34)', glow: 0.3,
  },
  light: {
    face: 'linear-gradient(160deg, #FFFFFF 0%, #F4F7FB 100%)', back: 'linear-gradient(160deg, #FFFFFF 0%, #F4F7FB 100%)',
    ink: '#0B111C', text: '#1F2A3C', muted: '#56667D', accent: '#2F659D', line: 'rgba(11,17,28,.14)', band: '#EAF1F9',
    photo: '#E3EAF4', chip: '#E3EEFA', chipLine: '#B6CDEA', glow: 0,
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
      <path d={drawing.path} fill="#0B111C" />
    </svg>
  )
}

/** A card face that scales as one piece: every size is a share of the card width (85.6 mm when printed). */
function CardFace({ children, className, style, background, label }: { children: ReactNode; className?: string; style?: CSSProperties; background: string; label: string }) {
  return (
    <div className={cn('id-card w-full', className)} style={{ containerType: 'inline-size' }}>
      <div
        className="relative isolate flex aspect-[85.6/54] w-full flex-col overflow-hidden"
        style={{ borderRadius: '4.2cqw', background, fontFamily: CARD_FONT, boxShadow: '0 26px 55px -28px rgba(0,0,0,.75), 0 0 0 1px rgba(255,255,255,.06)', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact', ...style }}
        role="img"
        aria-label={label}
      >
        {children}
      </div>
    </div>
  )
}

function stateLabel(state: IdCardState, status?: string) {
  if (state === 'valid') return 'Cleared for site'
  if (state === 'blocked') return status ? `${status} · blocked` : 'Blocked'
  return status ? `${status} · not cleared` : 'Not cleared yet'
}

function Watermark({ state }: { state: IdCardState }) {
  if (state === 'valid') return null
  return (
    <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center" aria-hidden="true">
      <span
        className="-rotate-[9deg] whitespace-nowrap font-extrabold uppercase"
        style={{ fontSize: '3.4cqw', letterSpacing: '0.16em', padding: '1.2cqw 3cqw', borderRadius: '1.6cqw', border: `0.45cqw solid ${state === 'blocked' ? '#E26D6D' : '#E9A47F'}`, color: state === 'blocked' ? '#F59A9A' : '#F5B69E', background: 'rgba(11,17,28,.78)' }}
      >
        {state === 'blocked' ? 'Blocked · do not use' : 'Not valid for site access'}
      </span>
    </div>
  )
}

function QrSlot({ value, label, size, caption, tone }: { value?: string; label: string; size: string; caption?: ReactNode; tone: IdCardTone }) {
  const palette = PALETTES[tone]
  return (
    <div className="flex flex-col items-center" style={{ gap: '1cqw' }}>
      <div style={{ background: '#FFFFFF', padding: '0.8cqw', borderRadius: '1.6cqw', boxShadow: tone === 'dark' ? '0 1.6cqw 3.4cqw -1.6cqw rgba(0,0,0,.55)' : `0 0 0 0.25cqw ${palette.line}` }}>
        {value ? (
          <CardQr value={value} label={label} size={size} margin={2} />
        ) : (
          <div className="grid place-items-center text-center font-bold" style={{ width: size, height: size, color: '#56667D', fontSize: '1.9cqw', lineHeight: 1.25, border: '0.3cqw dashed #B6C3D4', borderRadius: '1cqw', padding: '1cqw' }}>
            QR is added when the card is issued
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
  const statusColor = cardState === 'valid' ? '#1C7F62' : cardState === 'blocked' ? '#B4413C' : '#A85A39'
  const label = { fontSize: '2cqw', letterSpacing: '0.11em', color: palette.muted, fontWeight: 800, textTransform: 'uppercase' as const }
  const value = { fontSize: '2.7cqw', fontWeight: 700, color: palette.text, lineHeight: 1.15 }
  return (
    <CardFace className={className} style={style} background={palette.face} label={`ID card for ${data.name}, card number ${data.code}`}>
      {palette.glow > 0 && (
        <>
          <div className="pointer-events-none absolute rounded-full" style={{ right: '-12cqw', top: '-16cqw', width: '48cqw', height: '48cqw', background: `radial-gradient(circle, rgba(141,185,240,${palette.glow}), transparent 64%)` }} />
          <div className="pointer-events-none absolute rounded-full" style={{ left: '-8cqw', bottom: '-18cqw', width: '42cqw', height: '42cqw', background: 'radial-gradient(circle, rgba(67,139,216,.2), transparent 66%)' }} />
        </>
      )}
      <ShieldMark size={40} className="pointer-events-none absolute -bottom-[11cqw] -right-[7cqw] opacity-[0.055] size-[40cqw]!" />
      <div className="absolute inset-x-0 top-0" style={{ height: '0.9cqw', background: `linear-gradient(90deg, ${palette.accent}, #F5B69E 35%, rgba(141,185,240,0) 92%)` }} />

      {/* Header */}
      <div className="relative flex items-center justify-between" style={{ padding: '3.6cqw 5cqw 0', gap: '3cqw' }}>
        <div className="flex min-w-0 items-center" style={{ gap: '1.8cqw' }}>
          <ShieldMark size={24} className="size-[6.4cqw]!" />
          <div className="leading-none">
            <div style={{ fontFamily: DISPLAY_FONT, fontWeight: 700, letterSpacing: '0.2em', fontSize: '3.5cqw', color: palette.ink }}>SENTRA<span style={{ color: palette.accent }}>VA</span></div>
            <div style={{ ...label, fontSize: '1.85cqw', letterSpacing: '0.2em', marginTop: '0.9cqw' }}>Worker ID card</div>
          </div>
        </div>
        <div className="min-w-0 text-right leading-none">
          <div className="truncate" style={{ fontFamily: DISPLAY_FONT, fontSize: '2.6cqw', fontWeight: 700, color: palette.accent, maxWidth: '46cqw' }}>{data.project || 'Site access'}</div>
          {data.site && <div className="truncate" style={{ ...label, fontSize: '1.85cqw', marginTop: '0.9cqw' }}>{data.site}</div>}
        </div>
      </div>

      {/* Body */}
      <div className="relative flex min-h-0 flex-1 items-center" style={{ padding: '2.4cqw 5cqw 2.2cqw', gap: '3.4cqw' }}>
        <div className="relative shrink-0" style={{ width: '24cqw' }}>
          <div className="aspect-[4/5] w-full overflow-hidden" style={{ borderRadius: '2.2cqw', border: `0.3cqw solid ${palette.line}`, background: palette.photo }}>
            <WorkerPortrait name={data.name} code={data.code} photoUrl={data.photoUrl} rounded="lg" className="h-full w-full rounded-none" />
          </div>
          {showStatus && (
            <div className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-extrabold uppercase" style={{ bottom: '-1.6cqw', fontSize: '1.7cqw', letterSpacing: '0.08em', padding: '0.55cqw 1.4cqw', borderRadius: '9cqw', background: statusColor, color: '#fff', boxShadow: '0 0.8cqw 2cqw rgba(0,0,0,.35)' }}>
              ● {stateLabel(cardState, data.status)}
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <div style={{ fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: '4.7cqw', lineHeight: 1.06, letterSpacing: '-0.015em', color: palette.ink, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{data.name}</div>
          <div className="self-start truncate font-extrabold uppercase" style={{ marginTop: '1.3cqw', fontSize: '2.1cqw', letterSpacing: '0.07em', padding: '0.6cqw 1.3cqw', borderRadius: '1cqw', background: palette.chip, color: palette.accent, border: `0.25cqw solid ${palette.chipLine}`, maxWidth: '100%' }}>{data.role || 'General worker'}</div>
          <div className="grid" style={{ marginTop: '2.2cqw', gridTemplateColumns: 'auto 1fr', columnGap: '2cqw', rowGap: '1.25cqw', alignItems: 'baseline' }}>
            <span style={label}>Company</span>
            <span className="truncate" style={value}>{data.contractor || '—'}</span>
            <span style={label}>Card no.</span>
            <span className="truncate" style={{ ...value, fontFamily: MONO_FONT, letterSpacing: '0.02em' }}>{data.code}{data.issueNo && data.issueNo > 1 ? ` · ${data.issueNo}` : ''}</span>
            <span style={label}>Valid until</span>
            <span className="truncate" style={{ ...value, color: palette.accent }}>{data.validUntil ? formatDate(data.validUntil) : 'Until project exit'}</span>
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-center justify-center" style={{ width: '18cqw' }}>
          <QrSlot value={data.qrValue} label={`QR code to check the ID card of ${data.name}`} size="16cqw" tone={tone} caption={<div className="text-center font-extrabold uppercase leading-none" style={{ fontSize: '1.75cqw', letterSpacing: '0.12em', color: palette.muted }}>Scan to check</div>} />
        </div>
      </div>

      {/* Footer */}
      <div className="relative flex items-center justify-between" style={{ padding: '1.7cqw 5cqw', gap: '2cqw', background: palette.band, borderTop: `0.25cqw solid ${palette.line}` }}>
        <span className="truncate font-bold" style={{ fontSize: '2cqw', color: palette.text }}>{data.bloodGroup ? <>Blood group <span style={{ color: palette.accent, fontWeight: 800 }}>{data.bloodGroup}</span></> : 'Wear this card at all times on site'}</span>
        <span className="shrink-0" style={{ fontSize: '1.85cqw', color: palette.muted, fontFamily: MONO_FONT, fontWeight: 600 }}>{data.issued ? `Issued ${formatDate(data.issued)}` : ''}</span>
      </div>
      <Watermark state={cardState} />
    </CardFace>
  )
}

export function IdCardBack({ data, className, style, tone = 'dark', state }: IdCardProps) {
  const palette = PALETTES[tone]
  const cardState = state ?? cardStateForStatus(data.status)
  const label = { fontSize: '1.9cqw', letterSpacing: '0.13em', color: palette.muted, fontWeight: 800, textTransform: 'uppercase' as const }
  const rules = [
    'Wear this card where it can be seen at all times on site.',
    'Valid only for the project and dates on the front.',
    'Follow the site induction, PPE and permit rules.',
    'Report a lost card to the safety office at once.',
  ]
  return (
    <CardFace className={className} style={style} background={palette.back} label={`Back of the ID card for ${data.name}`}>
      <div className="absolute inset-x-0 top-0" style={{ height: '0.9cqw', background: `linear-gradient(90deg, rgba(141,185,240,0) 8%, #F5B69E 65%, ${palette.accent})` }} />
      <div className="relative flex min-h-0 flex-1" style={{ padding: '4.4cqw 5cqw 2cqw', gap: '4cqw' }}>
        <div className="flex min-w-0 flex-1 flex-col">
          <div style={{ fontFamily: DISPLAY_FONT, fontSize: '3.1cqw', fontWeight: 700, color: palette.accent, lineHeight: 1.1 }}>Conditions of site access</div>
          <ul className="m-0 list-none p-0" style={{ marginTop: '1.8cqw', display: 'grid', rowGap: '1.05cqw' }}>
            {rules.map((rule) => (
              <li key={rule} className="flex" style={{ fontSize: '2.15cqw', lineHeight: 1.32, color: palette.text, fontWeight: 600, gap: '1.2cqw' }}>
                <span aria-hidden="true" style={{ color: palette.accent }}>•</span>
                <span>{rule}</span>
              </li>
            ))}
          </ul>
          <div className="mt-auto grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '2.4cqw', paddingTop: '2cqw' }}>
            <div className="min-w-0">
              <div style={label}>In an emergency</div>
              <div className="truncate" style={{ fontSize: '2.35cqw', fontWeight: 700, color: palette.ink, marginTop: '0.6cqw' }}>{data.emergency || 'Site control room'}</div>
            </div>
            <div className="min-w-0">
              <div style={label}>If found</div>
              <div style={{ fontSize: '2.35cqw', fontWeight: 700, color: palette.ink, marginTop: '0.6cqw', lineHeight: 1.2 }}>Return to the site security gate</div>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-center" style={{ width: '31cqw' }}>
          <QrSlot
            value={data.qrValue}
            label={`QR code to check the ID card of ${data.name}`}
            size="28cqw"
            tone={tone}
            caption={(
              <div className="text-center" style={{ marginTop: '0.4cqw' }}>
                <div className="font-bold" style={{ fontSize: '1.95cqw', lineHeight: 1.25, color: palette.text }}>Scan with any phone camera to check this card</div>
                <div style={{ fontSize: '2cqw', fontFamily: MONO_FONT, fontWeight: 700, color: palette.muted, marginTop: '0.6cqw' }}>{data.code}{data.issueNo ? ` · card ${data.issueNo}` : ''}</div>
              </div>
            )}
          />
        </div>
      </div>
      <div className="relative flex items-center justify-between" style={{ padding: '0 5cqw 2.6cqw', fontSize: '1.75cqw', letterSpacing: '0.14em', fontWeight: 800, textTransform: 'uppercase', color: palette.muted }}>
        <span>© 2026 SENTRAVA · Logesh Kannan</span>
        <span>Your site · Your team</span>
      </div>
      {cardState !== 'valid' && <Watermark state={cardState} />}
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

export { OBSIDIAN, ACCENT }
