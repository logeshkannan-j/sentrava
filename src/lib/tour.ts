/**
 * First-time guide ("Show me around"): a tiny event bus so any menu can start the tour,
 * plus a per-account "already seen" flag in this browser.
 * Signed-in accounts also keep the flag on the server (users.tour_completed_at).
 */

export const TOUR_START_EVENT = 'sentrava:tour-start'
const STORAGE_PREFIX = 'sentrava.tour.done:'

/** Open the guided tour from anywhere (help menu, account menu, Biggie...). */
export function startGuidedTour() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(TOUR_START_EVENT))
}

export function tourSeenHere(accountKey: string): boolean {
  try { return Boolean(window.localStorage.getItem(STORAGE_PREFIX + accountKey)) } catch { return false }
}

export function rememberTourHere(accountKey: string) {
  try { window.localStorage.setItem(STORAGE_PREFIX + accountKey, new Date().toISOString()) } catch { /* storage unavailable */ }
}
