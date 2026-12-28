// Worker photos and QR ID cards: types, server calls and small hooks shared by the ID card, gate and staff pages.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { apiRequest, getSessionToken } from './api'
import { useApp } from './app-context'
import type { ApiContext } from './types'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/+$/, '')

export type PersonType = 'worker' | 'staff'

export interface IdCardInfo {
  workerId: string
  /** Random card code carried by the QR. Replaced when a new card is issued. */
  code: string
  issueNo: number
  /** YYYY-MM-DD, or '' for no end date. */
  validUntil: string
  issuedAt: string
  issuedByName: string
  reason: string
  /** "<scan address>/verify/<code>" */
  verifyUrl: string
  /** The full QR text: only the check address with the random code — no personal data in the QR. */
  qrValue: string
  /** Rejected in ID Card Control. */
  blocked: boolean
  /** The valid-until date has passed. */
  expired: boolean
}

export interface IdCardsResponse {
  scanUrl: string
  source: 'setting' | 'env' | 'browser' | 'server'
  isLocal: boolean
  canReissue: boolean
  cards: Record<string, IdCardInfo>
}

export interface CardHistoryEntry {
  id: string
  issueNo: number
  status: 'active' | 'replaced' | 'cancelled'
  validUntil: string
  reason: string
  issuedAt: string
  issuedByName: string
  endedAt: string | null
  endedByName: string
  endedReason: string
  codeEnd: string
}

export interface PhotoIndex {
  worker: Record<string, string>
  staff: Record<string, string>
}

export interface ScanAddressSettings {
  scanUrl: string
  envUrl: string
  effectiveUrl: string
  source: 'setting' | 'env' | 'browser' | 'server'
  isLocal: boolean
  canEdit: boolean
}

export type VerifyStatus = 'valid' | 'expired' | 'blocked' | 'suspended' | 'pending' | 'replaced' | 'not_found' | 'rate_limited'

export interface VerifyCard {
  name: string
  company: string
  trade: string
  project: string
  site: string
  cardNumber: string
  issueNo: number
  validUntil: string
  inductionDate: string
  fitness: { label: string; date: string } | null
  hasPhoto: boolean
  photoUrl: string
}

export interface VerifyResponse {
  status: VerifyStatus
  checkedAt: string
  timezone: string
  orgName: string
  endedOn?: string
  card?: VerifyCard
  error?: string
}

/** Details printed on the card, copied into the QR address after "#" (never sent to the server). */
export interface CardFragment {
  name?: string
  company?: string
  trade?: string
  project?: string
  cardNumber?: string
  validUntil?: string
}

// ---------- Card codes ----------

const CARD_CODE = /^[0-9A-HJKMNP-TV-Z]{20}$/

export function normalizeCardCode(value: string): string {
  const cleaned = value.trim().toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')
  return CARD_CODE.test(cleaned) ? cleaned : ''
}

/** Card code from a scanned QR address (".../verify/CODE#...") or a typed card code; '' for anything else. */
export function parseScannedCardCode(text: string): string {
  const value = text.trim()
  if (!value || value.length > 2000) return ''
  const fromAddress = value.match(/(?:^|[/#])verify\/([0-9a-z-]{16,40})/i)
  if (fromAddress) return normalizeCardCode(fromAddress[1])
  return /^[0-9a-z\s-]{20,30}$/i.test(value) ? normalizeCardCode(value) : ''
}

/** Worker code from the QR printed on older cards ("SENTRAVA:WORKER:WRK-08421"). */
export function legacyWorkerCode(text: string): string {
  const match = text.trim().match(/^SENTRAVA:WORKER:([A-Z0-9][A-Z0-9-]{1,40})$/i)
  return match ? match[1].toUpperCase() : ''
}

export function readCardFragment(hash: string): CardFragment {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const pick = (key: string) => {
    const value = params.get(key)?.trim()
    return value ? value.slice(0, 80) : undefined
  }
  return { name: pick('n'), company: pick('o'), trade: pick('t'), project: pick('p'), cardNumber: pick('no'), validUntil: pick('u') }
}

export function isLocalAddress(address: string): boolean {
  try {
    const host = new URL(address).hostname.toLowerCase()
    return host === 'localhost' || host.endsWith('.localhost') || host.startsWith('127.') || host === '[::1]' || host === '0.0.0.0'
  } catch {
    return false
  }
}

// ---------- Permissions (the server checks again) ----------

const includesType = (types: string[] | '*' | undefined, type: string) => types === '*' || (Array.isArray(types) && types.includes(type))

export function canChangeWorkerPhotos(context?: ApiContext): boolean {
  return Boolean(context && (includesType(context.createTypes, 'worker') || context.canControlIdCards))
}

export function canChangeStaffPhotos(context?: ApiContext): boolean {
  return Boolean(context?.canManageStaff)
}

// ---------- Server calls ----------

export function getIdCards(signal?: AbortSignal): Promise<IdCardsResponse> {
  return apiRequest<IdCardsResponse>(`/id-cards?origin=${encodeURIComponent(window.location.origin)}`, { signal })
}

export function reissueIdCard(workerId: string, input: { reason: string; validUntil?: string }): Promise<{ card: IdCardInfo }> {
  return apiRequest(`/id-cards/${encodeURIComponent(workerId)}/reissue?origin=${encodeURIComponent(window.location.origin)}`, { method: 'POST', body: JSON.stringify(input) })
}

export function getCardHistory(workerId: string, signal?: AbortSignal): Promise<{ history: CardHistoryEntry[] }> {
  return apiRequest(`/id-cards/${encodeURIComponent(workerId)}/history`, { signal })
}

export function getScanAddressSettings(signal?: AbortSignal): Promise<ScanAddressSettings> {
  return apiRequest(`/id-cards/settings?origin=${encodeURIComponent(window.location.origin)}`, { signal })
}

export function saveScanAddress(scanUrl: string): Promise<ScanAddressSettings> {
  return apiRequest(`/id-cards/settings?origin=${encodeURIComponent(window.location.origin)}`, { method: 'PUT', body: JSON.stringify({ scanUrl }) })
}

export function getPhotoIndex(signal?: AbortSignal): Promise<PhotoIndex> {
  return apiRequest('/photos', { signal })
}

export function uploadPhoto(type: PersonType, id: string, dataUrl: string, projectId?: string): Promise<{ photo: { tag: string } }> {
  return apiRequest(`/photos/${type}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ dataUrl }), projectId })
}

export function deletePhoto(type: PersonType, id: string, projectId?: string): Promise<{ ok: boolean; removed: boolean }> {
  return apiRequest(`/photos/${type}/${encodeURIComponent(id)}`, { method: 'DELETE', projectId })
}

/** Public card check: no sign-in. Never throws for a normal "not found". */
export async function verifyCard(code: string, signal?: AbortSignal): Promise<VerifyResponse> {
  const response = await fetch(`${apiBaseUrl}/verify/${encodeURIComponent(code)}`, { signal, credentials: 'omit', headers: { accept: 'application/json' } })
  let payload: unknown = null
  try { payload = await response.json() } catch { payload = null }
  if (response.status === 429) {
    return { status: 'rate_limited', checkedAt: new Date().toISOString(), timezone: 'Asia/Kolkata', orgName: '', error: (payload as { error?: string } | null)?.error }
  }
  if (!response.ok || !payload || typeof payload !== 'object') throw new Error('The check could not be completed. Check the internet connection and try again.')
  return payload as VerifyResponse
}

export function publicPhotoUrl(path: string): string {
  return path.startsWith('/api/') ? `${apiBaseUrl}${path.slice(4)}` : path
}

// ---------- Hooks ----------

export function useIdCards(enabled = true) {
  const { projectId } = useApp()
  return useQuery({
    queryKey: ['id-cards', projectId],
    queryFn: ({ signal }) => getIdCards(signal),
    enabled,
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  })
}

export function usePhotoIndex(enabled = true) {
  const { projectId } = useApp()
  return useQuery({
    queryKey: ['photo-index', projectId],
    queryFn: ({ signal }) => getPhotoIndex(signal),
    enabled,
    staleTime: 60_000,
    placeholderData: (previous) => previous,
  })
}

/** Refresh photo and card lists after a change. */
export function useRefreshIdCardData() {
  const queryClient = useQueryClient()
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['photo-index'] })
    void queryClient.invalidateQueries({ queryKey: ['id-cards'] })
  }, [queryClient])
}

// ---------- Photo loading ----------
// Photos are only for signed-in staff, so they are fetched with the session (like attachment downloads) and shown
// from a local copy. Each address includes the photo's version, so a changed photo is fetched again.

const loaded = new Map<string, string>()
const failed = new Set<string>()
const inFlight = new Map<string, Promise<string | null>>()
const listeners = new Set<() => void>()
const MAX_CACHED = 400

function notify() { for (const listener of listeners) listener() }
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function photoPath(type: PersonType, id: string, tag: string | undefined | null): string | null {
  return tag ? `${apiBaseUrl}/photos/${type}/${encodeURIComponent(id)}?v=${encodeURIComponent(tag)}` : null
}

/** Load a photo into the local cache; resolves to a displayable address, or null when it cannot be loaded. */
export function loadPhoto(url: string): Promise<string | null> {
  const ready = loaded.get(url)
  if (ready) return Promise.resolve(ready)
  if (failed.has(url)) return Promise.resolve(null)
  const running = inFlight.get(url)
  if (running) return running
  const headers = new Headers()
  const token = getSessionToken()
  if (token) headers.set('authorization', `Bearer ${token}`)
  const promise = fetch(url, { headers, credentials: 'same-origin' })
    .then(async (response) => {
      if (!response.ok) throw new Error(String(response.status))
      const objectUrl = URL.createObjectURL(await response.blob())
      loaded.set(url, objectUrl)
      while (loaded.size > MAX_CACHED) {
        const [oldest, oldUrl] = loaded.entries().next().value as [string, string]
        loaded.delete(oldest)
        URL.revokeObjectURL(oldUrl)
      }
      return objectUrl
    })
    .catch(() => { failed.add(url); return null })
    .finally(() => { inFlight.delete(url); notify() })
  inFlight.set(url, promise)
  return promise
}

/** Show a stored photo: returns a displayable address once loaded, otherwise undefined (show initials meanwhile). */
export function usePhotoSrc(url: string | null | undefined): string | undefined {
  const src = useSyncExternalStore(subscribe, () => (url ? loaded.get(url) : undefined))
  useEffect(() => {
    if (url && !loaded.has(url)) void loadPhoto(url)
  }, [url])
  return src
}

/** The photo address of a worker or staff member, from the photo list of the current project. */
export function usePersonPhoto(type: PersonType, id: string | null | undefined, index: PhotoIndex | undefined): string | undefined {
  const url = id ? photoPath(type, id, index?.[type]?.[id]) : null
  return usePhotoSrc(url)
}
