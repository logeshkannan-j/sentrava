// The site's calendar. "Today", "overdue", "this week" and new reference years are days on the site's clock,
// in the organization's time zone (Settings, India by default). The UTC date is not used for them: in India it is
// still yesterday until 05:30 in the morning.

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata'

let siteZone = DEFAULT_TIME_ZONE
const formatters = new Map()

function formatterFor(zone) {
  let formatter = formatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    formatters.set(zone, formatter)
  }
  return formatter
}

/** True for a time zone this computer knows, such as "Asia/Kolkata" or "UTC". */
export function isTimeZone(zone) {
  if (typeof zone !== 'string' || !zone.trim()) return false
  try {
    formatterFor(zone.trim())
    return true
  } catch {
    return false
  }
}

/** Count days in this zone from now on. A missing or unknown zone means India. Returns the zone now in use. */
export function setSiteTimeZone(zone) {
  siteZone = isTimeZone(zone) ? zone.trim() : DEFAULT_TIME_ZONE
  return siteZone
}

export const siteTimeZone = () => siteZone

/** The day (YYYY-MM-DD) that a moment falls on at the site, or in `timeZone`. An invalid moment gives ''. */
export function siteDay(at = new Date(), timeZone = siteZone) {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  const zone = isTimeZone(timeZone) ? timeZone.trim() : DEFAULT_TIME_ZONE
  const parts = Object.fromEntries(formatterFor(zone).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

const timeFormatters = new Map()

function timeFormatterFor(zone) {
  let formatter = timeFormatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    timeFormatters.set(zone, formatter)
  }
  return formatter
}

/** The site day and minute-of-day (0–1439) a moment falls on, in `timeZone`. */
export function siteDayAndMinutes(at = new Date(), timeZone = siteZone) {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return { day: '', minutes: null }
  const zone = isTimeZone(timeZone) ? timeZone.trim() : DEFAULT_TIME_ZONE
  const parts = Object.fromEntries(timeFormatterFor(zone).formatToParts(date).map((part) => [part.type, part.value]))
  const minutes = Number(parts.hour) * 60 + Number(parts.minute)
  return { day: siteDay(date, zone), minutes: Number.isFinite(minutes) ? minutes : null }
}

/** The UTC offset (ms to subtract from a UTC reading to get wall time there) of `timeZone` at an instant. */
function zoneOffsetMs(at, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map((part) => [part.type, part.value]))
  const asUtc = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.000Z`)
  return asUtc - Math.floor(at.getTime() / 1000) * 1000
}

/**
 * The instant a wall-clock time ("HH:MM") on a site day happens, as a Date.
 * Used to draw shift window boundaries (a night shift belongs to the day it started).
 */
export function zonedInstant(day, time, timeZone = siteZone) {
  const zone = isTimeZone(timeZone) ? timeZone.trim() : DEFAULT_TIME_ZONE
  const guess = Date.parse(`${day}T${time}:00.000Z`)
  if (!Number.isFinite(guess)) return null
  let instant = guess - zoneOffsetMs(new Date(guess), zone)
  instant = guess - zoneOffsetMs(new Date(instant), zone)
  return new Date(instant)
}

/** `count` days after a YYYY-MM-DD day string (plain calendar arithmetic, no time zone involved). */
export function addDaysToDay(day, count) {
  const date = new Date(`${day}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime())) return ''
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

/** The site day `count` days after the day of `at` (today by default); negative counts go back. */
export function siteDayPlus(count, at = new Date(), timeZone = siteZone) {
  const day = siteDay(at, timeZone)
  if (!day) return ''
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}
