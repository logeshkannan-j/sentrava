// GPS readings for the security gate: distance between a gate point and where a device says it is,
// checked on the server. A browser can claim any coordinates, so the reading is only trusted when it
// is complete, fresh (recently taken) and accurate enough; spoofed far-away coordinates simply fail
// the distance check like any other outside reading.

/** Readings less accurate than this (metres) are refused: the true position could be outside the zone. */
export const GPS_MAX_ACCURACY_M = 75
/** A reading older than this is refused, so a scan cannot reuse a reading taken somewhere else earlier. */
export const GPS_MAX_AGE_MS = 2 * 60_000
/** How far ahead of the server clock a device clock may be before its reading looks forged. */
export const GPS_FUTURE_SKEW_MS = 60_000

const EARTH_RADIUS_M = 6_371_000
const toRadians = (degrees) => (degrees * Math.PI) / 180

/** Great-circle distance in metres between two {lat,lng} points (degrees). */
export function distanceM(a, b) {
  const lat1 = toRadians(Number(a?.lat))
  const lng1 = toRadians(Number(a?.lng))
  const lat2 = toRadians(Number(b?.lat))
  const lng2 = toRadians(Number(b?.lng))
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return Number.NaN
  const dLat = lat2 - lat1
  const dLng = lng2 - lng1
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

const finiteOrNull = (value) => {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** The numbers of a submitted reading, or nulls where a part is missing or not a number. */
export function readGpsNumbers(reading) {
  if (!reading || typeof reading !== 'object') return { lat: null, lng: null, accuracyM: null, capturedAt: null }
  const lat = finiteOrNull(reading.lat ?? reading.latitude)
  const lng = finiteOrNull(reading.lng ?? reading.longitude)
  const accuracyM = finiteOrNull(reading.accuracyM ?? reading.accuracy)
  const stamp = reading.capturedAt ?? reading.timestamp ?? reading.captured_at
  const capturedMs = typeof stamp === 'number' ? stamp : Date.parse(String(stamp ?? ''))
  return {
    lat: lat !== null && lat >= -90 && lat <= 90 ? lat : null,
    lng: lng !== null && lng >= -180 && lng <= 180 ? lng : null,
    accuracyM: accuracyM !== null && accuracyM >= 0 ? accuracyM : null,
    capturedAt: Number.isFinite(capturedMs) ? new Date(capturedMs).toISOString() : null,
    capturedMs: Number.isFinite(capturedMs) ? capturedMs : null,
  }
}

/**
 * Judge one reading against one gate point. `gate` is {lat,lng,radiusM}; a gate without a point
 * (legacy sample gates) is not enforced and this is reported with `enforced:false`.
 */
export function validateGpsReading(reading, gate, now = Date.now()) {
  const numbers = readGpsNumbers(reading)
  const radiusM = gate?.radiusM ?? null
  const base = {
    enforced: true,
    gateId: gate?.id ?? '',
    distanceM: null,
    accuracyM: numbers.accuracyM,
    radiusM,
    lat: numbers.lat,
    lng: numbers.lng,
    capturedAt: numbers.capturedAt,
  }
  if (gate?.lat == null || gate?.lng == null) {
    return { ...base, enforced: false, ok: true, withinZone: true, code: '', message: '' }
  }
  if (!reading || typeof reading !== 'object') {
    return { ...base, ok: false, withinZone: false, code: 'LOCATION_REQUIRED', message: 'Location is needed to scan at this gate. Turn on location on this device and scan again.' }
  }
  if (numbers.lat === null || numbers.lng === null || numbers.accuracyM === null) {
    return { ...base, ok: false, withinZone: false, code: 'LOCATION_INVALID', message: 'The location reading is not valid. Move to open sky and scan again.' }
  }
  if (numbers.accuracyM > GPS_MAX_ACCURACY_M) {
    return { ...base, ok: false, withinZone: false, code: 'GPS_ACCURACY_POOR', message: `GPS accuracy is too poor (±${Math.round(numbers.accuracyM)} m). Move to open sky away from buildings and scan again.` }
  }
  if (numbers.capturedMs === null || now - numbers.capturedMs > GPS_MAX_AGE_MS || numbers.capturedMs - now > GPS_FUTURE_SKEW_MS) {
    return { ...base, ok: false, withinZone: false, code: 'LOCATION_STALE', message: 'This location reading is too old. The device will take a fresh one when you scan again.' }
  }
  const distance = Math.round(distanceM({ lat: gate.lat, lng: gate.lng }, numbers))
  const withinZone = distance <= radiusM
  return {
    ...base,
    ok: withinZone,
    withinZone,
    distanceM: distance,
    code: withinZone ? '' : 'OUT_OF_SITE_ZONE',
    message: withinZone ? '' : 'You are out of site zone.',
  }
}
