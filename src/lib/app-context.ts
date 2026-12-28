import { createContext, useContext } from 'react'
import type { ApiContext, PeriodKey, ProjectSummary } from './types'
import type { NavCreateConfig } from './navigation'

export interface PendingPrompt {
  prompt: string
  id: number
}

export interface AiFocus {
  type: string
  label: string
}

export interface AppContextValue {
  projectId: string
  setProjectId: (id: string) => void
  context: ApiContext | undefined
  projects: ProjectSummary[]
  activeNav: string
  navigate: (key: string) => void
  recentNav: string[]
  period: PeriodKey
  setPeriod: (period: PeriodKey) => void
  lockWorkspace: () => void
  /** Open the sign-in screen (used from the account menu while in local dev fallback). */
  openLogin: () => void
  /** End the server session and return to the sign-in screen when authentication is required. */
  logout: () => Promise<void>
  /** Register the AI assistant is currently focused on, derived from the visible screen or open record. */
  aiFocus: AiFocus | null
  openQuickCreate: (config: NavCreateConfig | null) => void
  openAI: (prompt?: string) => void
  openCommandPalette: (query?: string) => void
  paletteOpen: boolean
  paletteSeed: string
  setPaletteOpen: (open: boolean) => void
  pendingAiPrompt: PendingPrompt | null
  consumeAiPrompt: () => void
  pendingRecord: { id: string; type?: string; module?: string; nonce: number } | null
  /** Opens a record. A worker waiting for its ID check (pass its status) opens the check in ID cards instead. */
  openRecord: (record: { id: string; type?: string; module?: string; status?: string }) => void
  consumePendingRecord: () => void
  /**
   * Start loading a page's code before it is opened (call it when its menu item is hovered, focused or pressed),
   * so the page appears at once. Safe to call often; does nothing when the page is already loaded.
   */
  warmPage: (key: string) => void
  /** The same for the search box (command palette). */
  warmCommandPalette: () => void
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppContext.Provider')
  return context
}

export const periodLabels: Record<PeriodKey, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
  quarter: 'This quarter',
}
