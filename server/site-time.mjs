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

/** The site day `count` days after the day of `at` (today by default); negative counts go back. */
export function siteDayPlus(count, at = new Date(), timeZone = siteZone) {
  const day = siteDay(at, timeZone)
  if (!day) return ''
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}
