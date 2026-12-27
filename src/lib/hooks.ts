import { useCallback, useEffect, useRef, useState } from 'react'

export function useLocalStorageState<T>(key: string, initial: T | (() => T)): [T, (value: T | ((current: T) => T)) => void] {
  const [state, setState] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key)
      if (raw !== null) return JSON.parse(raw) as T
    } catch { /* ignore */ }
    return typeof initial === 'function' ? (initial as () => T)() : initial
  })
  const set = useCallback((value: T | ((current: T) => T)) => {
    setState((current) => {
      const next = typeof value === 'function' ? (value as (cur: T) => T)(current) : value
      try { window.localStorage.setItem(key, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [key])
  return [state, set]
}

/**
 * A list of words kept in localStorage under `key` (pinned pages, folded menu sections). Anything else found
 * under the key is ignored and `fallback` is used. The update function receives the current list.
 */
export function useStoredList(key: string, fallback: readonly string[]): [string[], (change: (current: string[]) => string[]) => void] {
  const [list, setList] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(key)
      if (raw === null) return [...fallback]
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [...fallback]
    } catch { return [...fallback] }
  })
  const update = useCallback((change: (current: string[]) => string[]) => {
    setList((current) => {
      const next = change(current)
      try { window.localStorage.setItem(key, JSON.stringify(next)) } catch { /* storage unavailable: kept for this visit */ }
      return next
    })
  }, [key])
  return [list, update]
}

export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const listener = () => setMatches(media.matches)
    listener()
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }, [query])
  return matches
}

/**
 * Run something once the browser has nothing more urgent to do, or after `timeout` ms at the latest.
 * Returns a function that cancels it. Browsers without requestIdleCallback (Safari) wait a short moment instead.
 */
export function whenIdle(callback: () => void, timeout = 2000): () => void {
  if (typeof window === 'undefined') return () => undefined
  const request = window.requestIdleCallback as typeof window.requestIdleCallback | undefined
  if (request) {
    const id = request(() => callback(), { timeout })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(callback, Math.min(timeout, 400))
  return () => window.clearTimeout(id)
}

/** False at first, true once the page has settled (see `whenIdle`). For things that can wait until after the first paint. */
export function useIdle(timeout = 2000): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => whenIdle(() => setIdle(true), timeout), [timeout])
  return idle
}

export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

export function useInterval(callback: () => void, delay: number | null) {
  const saved = useRef(callback)
  useEffect(() => { saved.current = callback }, [callback])
  useEffect(() => {
    if (delay === null) return
    const timer = setInterval(() => saved.current(), delay)
    return () => clearInterval(timer)
  }, [delay])
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])
  return online
}

export function useCopyToClipboard(): [string | null, (text: string, label?: string) => Promise<boolean>] {
  const [copied, setCopied] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const copy = useCallback(async (text: string, label?: string) => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
      else {
        const area = document.createElement('textarea')
        area.value = text; area.style.position = 'fixed'; area.style.opacity = '0'
        document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove()
      }
      setCopied(label ?? text)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(null), 2200)
      return true
    } catch { return false }
  }, [])
  return [copied, copy]
}
