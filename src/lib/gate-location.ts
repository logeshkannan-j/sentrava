// The scanning device's GPS reading for the gate terminal. The browser only collects the reading;
// whether it may scan is decided by the server (server/geo.mjs), which re-checks freshness,
// accuracy and distance against the gate point every time.
import type { GateGpsReading } from './types'

/** Readings older than this are retaken instead of reused for a scan (mirrors the server limit). */
export const GPS_FRESH_MS = 2 * 60_000

const EARTH_RADIUS_M = 6_371_000
const toRadians = (degrees: number) => (degrees * Math.PI) / 180

/** Great-circle distance in metres between two points (degrees). */
export function distanceM(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  const lat1 = toRadians(from.lat)
  const lat2 = toRadians(to.lat)
  const dLat = toRadians(to.lat - from.lat)
  const dLng = toRadians(to.lng - from.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function isFreshReading(reading: GateGpsReading | null | undefined, maxAgeMs = GPS_FRESH_MS): boolean {
  if (!reading) return false
  const captured = Date.parse(reading.capturedAt)
  return Number.isFinite(captured) && Date.now() - captured >= -60_000 && Date.now() - captured <= maxAgeMs
}

function locationErrorMessage(error: GeolocationPositionError): string {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return 'Location permission is blocked for this site. Allow location for this site in the browser settings, then scan again.'
    case error.TIMEOUT:
      return 'The location took too long. Move to open sky and try again.'
    default:
      return 'The location could not be read. Move to open sky and try again.'
  }
}

/** Take one high-accuracy reading now. Rejects with a plain message a guard can act on. */
export function getCurrentGpsReading(): Promise<GateGpsReading> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.isSecureContext) {
      reject(new Error('Location only works on a secure (https) address. Open the gate on its https address, then scan again.'))
      return
    }
    if (!navigator.geolocation) {
      reject(new Error('This device cannot report its location. Use a phone with location turned on for gate scanning.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracyM: position.coords.accuracy,
        capturedAt: new Date(position.timestamp || Date.now()).toISOString(),
      }),
      (error) => reject(new Error(locationErrorMessage(error))),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    )
  })
}
