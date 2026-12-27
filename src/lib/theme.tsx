import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ThemeMode } from './types'

/** How large the lettering is. Every size in the app is in rem, so changing the root size scales everything. */
export type TextSize = 'normal' | 'large' | 'larger'

interface ThemeContextValue {
  theme: ThemeMode
  resolvedTheme: 'dark' | 'light'
  setTheme: (theme: ThemeMode) => void
  textSize: TextSize
  setTextSize: (size: TextSize) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)
const STORAGE_KEY = 'sentrava.theme'
const TEXT_SIZE_KEY = 'sentrava.textSize'

/** The page colour behind everything, for the browser's own bars. Same values as index.html and the manifest. */
const THEME_COLOR = { light: '#eceeeb', dark: '#101214' } as const

/** Root font size for each text size. "Normal" leaves the browser's own setting alone. Same values as index.html. */
const ROOT_FONT_SIZE: Record<TextSize, string> = { normal: '', large: '106.25%', larger: '112.5%' }

function getSystemTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY)
      if (stored === 'dark' || stored === 'light' || stored === 'system') return stored
    } catch { /* ignore */ }
    return 'light'
  })
  const [textSize, setTextSizeState] = useState<TextSize>(() => {
    try {
      const stored = window.localStorage.getItem(TEXT_SIZE_KEY)
      if (stored === 'large' || stored === 'larger') return stored
    } catch { /* ignore */ }
    return 'normal'
  })
  const [systemTheme, setSystemTheme] = useState<'dark' | 'light'>(getSystemTheme)
  const resolvedTheme = theme === 'system' ? systemTheme : theme

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const listener = () => setSystemTheme(media.matches ? 'dark' : 'light')
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const apply = (mode: 'dark' | 'light') => { root.dataset.theme = mode; root.style.colorScheme = mode }
    apply(resolvedTheme)
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', THEME_COLOR[resolvedTheme])
    // Paper is white: a page printed in the dark theme would put light text on it, so print in the light theme.
    const beforePrint = () => apply('light')
    const afterPrint = () => apply(resolvedTheme)
    window.addEventListener('beforeprint', beforePrint)
    window.addEventListener('afterprint', afterPrint)
    return () => { window.removeEventListener('beforeprint', beforePrint); window.removeEventListener('afterprint', afterPrint) }
  }, [resolvedTheme])

  useEffect(() => {
    document.documentElement.style.fontSize = ROOT_FONT_SIZE[textSize]
    document.documentElement.dataset.textSize = textSize
  }, [textSize])

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next)
    try { window.localStorage.setItem(STORAGE_KEY, next) } catch { /* ignore */ }
  }, [])

  const setTextSize = useCallback((next: TextSize) => {
    setTextSizeState(next)
    try { window.localStorage.setItem(TEXT_SIZE_KEY, next) } catch { /* ignore */ }
  }, [])

  const value = useMemo(() => ({ theme, resolvedTheme, setTheme, textSize, setTextSize }), [theme, resolvedTheme, setTheme, textSize, setTextSize])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('useTheme must be used inside ThemeProvider')
  return context
}
