import type { GasKey, GasLimit, PermitGasTest } from './permit-types'
import type { Tone } from './utils'

/** Wall-clock parts of an instant in the site's time zone. */
function zoneParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') }
}

const pad = (value: number) => String(value).padStart(2, '0')

/** ISO time → "2026-12-22T08:00" in site time, for a datetime-local input. */
export function isoToSiteInput(iso: string, timeZone: string): string {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  const local = zoneParts(new Date(time), timeZone)
  return `${local.year}-${pad(local.month)}-${pad(local.day)}T${pad(local.hour)}:${pad(local.minute)}`
}

/** "2026-12-22T08:00" typed as site time → ISO time ('' when empty or invalid). */
export function siteInputToIso(value: string, timeZone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value)
  if (!match) return ''
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  let guess = wall
  for (let pass = 0; pass < 2; pass += 1) {
    const local = zoneParts(new Date(guess), timeZone)
    guess = wall - (Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - guess)
  }
  return new Date(guess).toISOString()
}

/** "22 Dec 2026, 08:00" in site time. */
export function formatSiteTime(iso: string | undefined | null, timeZone: string, { year = true }: { year?: boolean } = {}): string {
  if (!iso) return ''
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, day: '2-digit', month: 'short', ...(year ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(time))
}

export function formatSiteDate(iso: string | undefined | null, timeZone: string): string {
  if (!iso) return ''
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(time))
}

export function browserTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return '' }
}

const requiredGas = (permitType: string): GasKey[] => (permitType === 'Confined space' ? ['o2', 'lel', 'h2s', 'co'] : ['o2', 'lel'])

/** Same rule as the server: is this gas reading inside safe limits? */
export function gasReadingResult(reading: Partial<PermitGasTest>, permitType: string, limits: Record<GasKey, GasLimit>) {
  const issues: string[] = []
  for (const key of ['o2', 'lel', 'h2s', 'co'] as GasKey[]) {
    const limit = limits[key]
    const value = reading[key]
    if (value === null || value === undefined || (value as unknown) === '') {
      if (requiredGas(permitType).includes(key)) issues.push(`${limit.label} not recorded`)
      continue
    }
    const number = Number(value)
    if (limit.min !== undefined && number < limit.min) issues.push(`${limit.label} too low`)
    if (limit.max !== undefined && (key === 'o2' ? number > limit.max : number >= limit.max)) issues.push(`${limit.label} too high`)
  }
  return { pass: issues.length === 0, issues }
}

export function gasLimitText(limit: GasLimit, key: GasKey): string {
  if (key === 'o2') return `${limit.min}–${limit.max} ${limit.unit}`
  return `below ${limit.max} ${limit.unit}`
}

export function permitStatusTone(status: string): Tone {
  switch (status) {
    case 'Draft': return 'info'
    case 'Submitted': case 'Pending approval': case 'Safety checked': case 'Expiring': return 'warning'
    case 'Approved': case 'Active': return 'success'
    case 'Suspended': case 'Expired': return 'critical'
    default: return 'neutral'
  }
}

/** Plain words for each status, as printed on the permit. */
export const PERMIT_STAMP: Record<string, { label: string; valid: boolean }> = {
  Draft: { label: 'Draft · not valid for work', valid: false },
  Submitted: { label: 'Waiting for safety check', valid: false },
  'Pending approval': { label: 'Waiting for safety check', valid: false },
  'Safety checked': { label: 'Waiting for approval', valid: false },
  Approved: { label: 'Approved · work not started', valid: true },
  Active: { label: 'Active · work in progress', valid: true },
  Expiring: { label: 'Active · ends soon', valid: true },
  Suspended: { label: 'Suspended · stop work', valid: false },
  Expired: { label: 'Expired · no work allowed', valid: false },
  Closed: { label: 'Closed', valid: false },
  Cancelled: { label: 'Cancelled', valid: false },
}

export const SIGN_BUTTON_LABELS: Record<string, string> = {
  request: 'Sign and send for safety check',
  check: 'Sign the safety check',
  approve: 'Approve and sign',
  extension: 'Extend the permit',
  handback: 'Hand back the permit',
  closure: 'Inspect and close the permit',
}

export const newId = () => Math.random().toString(36).slice(2, 10)

/** For each item: the section heading to show above it, or '' when it continues the section before. */
export function sectionHeadings(items: Array<{ section: string }>): string[] {
  let last = ''
  return items.map((item) => {
    const heading = item.section && item.section !== last ? item.section : ''
    if (item.section) last = item.section
    return heading
  })
}
