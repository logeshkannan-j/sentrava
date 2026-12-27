/**
 * SANTRA Downloads catalogue — safety forms, checklists, audits and monthly reporting files.
 *
 * The catalogue metadata lives in `shared/downloads-catalogue.json` so the Downloads page and the
 * server (Biggie's document handover) read the same list. The actual files live in
 * `public/downloads/<section>/` and are served from `/downloads/<section>/<file>`.
 * Sizes below are the exact byte sizes of the copied files (verified against the source PDFs/Excel files).
 * Work Permits intentionally leaves room for P-06 between P-05 and P-07 without any placeholder.
 */
import catalogue from '../../shared/downloads-catalogue.json'
import type { Tone } from './utils'

export type DownloadFileType = 'pdf' | 'xlsx' | 'xlsm' | 'pptx'
export type DownloadSectionId = 'work-permits' | 'checklists' | 'audits' | 'worker-fitness' | 'coshh' | 'monthly'

export interface DownloadFileEntry {
  fileName: string
  type: DownloadFileType
  /** Exact size in bytes, or null when the source file has not been supplied yet. */
  sizeBytes: number | null
  available: boolean
  /** Short name for this file when a card carries more than one (e.g. "Excel working file"). */
  label?: string
  /** Optional note shown next to the badge (e.g. macro-enabled guidance). */
  note?: string
  /** Public URL under /downloads/... — null when the file is not available. */
  url: string | null
}

export interface DownloadFormCard {
  id: string
  title: string
  formNumber?: string
  description: string
  files: DownloadFileEntry[]
  /** Archive metadata for monthly performance reports (grouped by year, then month, newest first). */
  archive?: { year: number; month: number }
}

export interface DownloadGroup {
  id: string
  title?: string
  description?: string
  /** When true, cards are grouped by year → month (newest first) instead of by form number. */
  archive?: boolean
  cards: DownloadFormCard[]
}

export interface DownloadSection {
  id: DownloadSectionId
  name: string
  /** Public folder under /downloads/ (same as the section id). */
  folder: string
  /** Matches the nav item key in navigation.ts. */
  navKey: string
  eyebrow: string
  description: string
  groups: DownloadGroup[]
}

interface RawCatalogueFile {
  fileName: string
  type: DownloadFileType
  sizeBytes: number | null
  label?: string
  note?: string
}

interface RawCatalogueCard {
  id: string
  title: string
  formNumber?: string
  description: string
  archive?: { year: number; month: number }
  files: RawCatalogueFile[]
}

interface RawCatalogueGroup {
  id: string
  title?: string
  description?: string
  archive?: boolean
  cards: RawCatalogueCard[]
}

interface RawCatalogueSection {
  id: DownloadSectionId
  name: string
  folder: string
  navKey: string
  eyebrow: string
  description: string
  groups: RawCatalogueGroup[]
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

/** All Downloads sections, in the exact main-menu order: 1 → 6. */
export const downloadSections: DownloadSection[] = (catalogue as { sections: RawCatalogueSection[] }).sections.map((section) => ({
  ...section,
  groups: section.groups.map((group) => ({
    ...group,
    cards: group.cards.map((card) => ({
      ...card,
      files: card.files.map((file) => ({
        ...file,
        available: file.sizeBytes !== null,
        url: file.sizeBytes === null ? null : `/downloads/${section.folder}/${file.fileName}`,
      })),
    })),
  })),
}))

export const downloadSectionById = Object.fromEntries(downloadSections.map((section) => [section.id, section])) as Record<DownloadSectionId, DownloadSection>

export function downloadSectionForNavKey(navKey: string): DownloadSection | undefined {
  return downloadSections.find((section) => section.navKey === navKey)
}

interface TypeMeta {
  label: string
  tone: Tone
}

const FILE_TYPE_META: Record<DownloadFileType, TypeMeta> = {
  pdf: { label: 'PDF', tone: 'neutral' },
  xlsx: { label: 'Excel', tone: 'neutral' },
  xlsm: { label: 'Excel with macros', tone: 'neutral' },
  pptx: { label: 'PowerPoint', tone: 'neutral' },
}

export function fileTypeMeta(type: DownloadFileType): TypeMeta {
  return FILE_TYPE_META[type]
}

/** Human-readable size from exact bytes, e.g. "108 KB" or "1.2 MB"; empty for a file not supplied yet. */
export function formatFileSize(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024).toLocaleString('en-IN')} KB`
  return `${bytes} B`
}

/** True when the card should show a "View in new tab" action (PDF files only). */
export function canPreviewInBrowser(type: DownloadFileType): boolean {
  return type === 'pdf'
}

/**
 * Sort key for a form number: numeric groups decide the order so P-01 < P-02 < P-10,
 * F-29-00 < F-30-00 and MWP-001 sits with numbered forms. Cards without a form number
 * keep their catalogue order and are listed after numbered cards.
 */
export function sortCardsByFormNumber(cards: DownloadFormCard[]): DownloadFormCard[] {
  const numbered: { card: DownloadFormCard; parts: number[]; index: number }[] = []
  const unnumbered: { card: DownloadFormCard; index: number }[] = []
  cards.forEach((card, index) => {
    const parts = card.formNumber ? (card.formNumber.match(/\d+/g) ?? []).map(Number) : []
    if (parts.length) numbered.push({ card, parts, index })
    else unnumbered.push({ card, index })
  })
  numbered.sort((a, b) => {
    const length = Math.max(a.parts.length, b.parts.length)
    for (let i = 0; i < length; i += 1) {
      const diff = (a.parts[i] ?? 0) - (b.parts[i] ?? 0)
      if (diff !== 0) return diff
    }
    return a.index - b.index
  })
  return [...numbered.map((entry) => entry.card), ...unnumbered.map((entry) => entry.card)]
}

/** Case-insensitive title filter used by the Downloads search box. */
export function filterCardsByTitle(cards: DownloadFormCard[], query: string): DownloadFormCard[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return cards
  return cards.filter((card) => card.title.toLowerCase().includes(needle))
}

export interface ArchiveMonthGroup {
  month: number
  monthLabel: string
  cards: DownloadFormCard[]
}

export interface ArchiveYearGroup {
  year: number
  months: ArchiveMonthGroup[]
}

/** Group archive cards by year (newest first) and within each year by month (newest first). */
export function groupArchiveCards(cards: DownloadFormCard[]): ArchiveYearGroup[] {
  const years = new Map<number, Map<number, DownloadFormCard[]>>()
  for (const card of cards) {
    const year = card.archive?.year ?? 0
    const month = card.archive?.month ?? 0
    if (!years.has(year)) years.set(year, new Map())
    const months = years.get(year)!
    if (!months.has(month)) months.set(month, [])
    months.get(month)!.push(card)
  }
  return [...years.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, months]) => ({
      year,
      months: [...months.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([month, monthCards]) => ({
          month,
          monthLabel: MONTH_NAMES[Math.max(0, Math.min(11, month - 1))] ?? String(month),
          cards: monthCards,
        })),
    }))
}

/** Total cards across every section (used for summary counts). */
export function totalDownloadCards(): number {
  return downloadSections.reduce((sum, section) => sum + section.groups.reduce((groupSum, group) => groupSum + group.cards.length, 0), 0)
}

/** Total files attached to cards in a section. */
export function sectionFileCount(section: DownloadSection): number {
  return section.groups.reduce((sum, group) => sum + group.cards.reduce((cardSum, card) => cardSum + card.files.length, 0), 0)
}
