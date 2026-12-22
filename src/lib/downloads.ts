/**
 * SENTRAVA Downloads catalogue — safety forms, checklists, audits and monthly reporting files.
 *
 * The actual files live in `public/downloads/<section>/` and are served from `/downloads/<section>/<file>`.
 * Sizes below are the exact byte sizes of the copied files (verified against the source PDFs/Excel files).
 * Work Permits intentionally leaves room for P-06 between P-05 and P-07 without any placeholder.
 */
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

const form = (
  section: DownloadSectionId,
  fileName: string,
  type: DownloadFileType,
  sizeBytes: number | null,
  options: { note?: string; label?: string } = {},
): DownloadFileEntry => ({
  fileName,
  type,
  sizeBytes,
  available: sizeBytes !== null,
  label: options.label,
  note: options.note,
  url: sizeBytes === null ? null : `/downloads/${section}/${fileName}`,
})

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

const workPermits: DownloadSection = {
  id: 'work-permits',
  name: 'Work Permits',
  folder: 'work-permits',
  navKey: 'downloads-work-permits',
  eyebrow: 'Downloads · Work Permits',
  description: 'Permit-to-work forms for general, lifting, height, excavation, electrical, night and confined-space work. View on screen or print.',
  groups: [
    {
      id: 'all',
      cards: [
        {
          id: 'wp-p01',
          title: 'General Work Permit',
          formNumber: 'P-01',
          description: 'Standard permit for general site work with hazard controls, PPE checks and authorisation sign-off.',
          files: [form('work-permits', 'CG-ORG-SFT-P-01-00_General_Work_Permit.pdf', 'pdf', 110527)],
        },
        {
          id: 'wp-p02',
          title: 'Lifting Work Permit',
          formNumber: 'P-02',
          description: 'Permit for lifting operations covering the lift plan, gear inspection and exclusion-zone controls.',
          files: [form('work-permits', 'CG-ORG-SFT-P-02-00_Lifting_Work_Permit.pdf', 'pdf', 109922)],
        },
        {
          id: 'wp-p03',
          title: 'Height Work Permit',
          formNumber: 'P-03',
          description: 'Permit for work at height covering fall protection, safe access and rescue arrangements.',
          files: [form('work-permits', 'CG-ORG-SFT-P-03-00_Height_Work_Permit.pdf', 'pdf', 112268)],
        },
        {
          id: 'wp-p04',
          title: 'Excavation Work Permit',
          formNumber: 'P-04',
          description: 'Permit for excavation covering underground service checks, shoring and edge protection.',
          files: [form('work-permits', 'CG-ORG-SFT-P-04-00_Excavation_Work_Permit_1.pdf', 'pdf', 109852)],
        },
        {
          id: 'wp-p05',
          title: 'Electrical Work Permit',
          formNumber: 'P-05',
          description: 'Permit for electrical work covering isolation, lock-out/tag-out and live-line precautions.',
          files: [form('work-permits', 'CG-ORG-SFT-P-05-00_Electrical_Work_Permit.pdf', 'pdf', 216661)],
        },
        {
          id: 'wp-p07',
          title: 'Night Work Permit',
          formNumber: 'P-07',
          description: 'Permit for night work covering illumination, visibility controls and added supervision.',
          files: [form('work-permits', 'CG-ORG-SFT-P-07-00_Night_Work_Permit.pdf', 'pdf', 213342)],
        },
        {
          id: 'wp-p08',
          title: 'Confined Space Work Permit',
          formNumber: 'P-08',
          description: 'Permit for confined space entry with gas testing, standby attendant and rescue plan.',
          files: [form('work-permits', 'CG-ORG-SFT-P-08-00_Confined_Space_Work_Permit.pdf', 'pdf', 106831)],
        },
      ],
    },
  ],
}

const checklists: DownloadSection = {
  id: 'checklists',
  name: 'Site Inspection Checklists',
  folder: 'checklists',
  navKey: 'downloads-checklists',
  eyebrow: 'Downloads · Site Inspection Checklists',
  description: 'Inspection checklists and test sheets for gondolas, MIVAN working platforms, RCCB / ELCB tests, earth pits and labour camps.',
  groups: [
    {
      id: 'all',
      cards: [
        {
          id: 'ck-rsp',
          title: 'RSP (Gondola) Safety Checklist – daily M–S tick sheet',
          description: 'Daily Monday-to-Saturday tick sheet for rope-suspended platform (gondola) safety checks.',
          files: [form('checklists', 'RSP_Gondola_Safety_Checklist.pdf', 'pdf', 27869)],
        },
        {
          id: 'ck-mivan',
          title: 'MIVAN Working Platform Pre-Inspection Checklist',
          formNumber: 'MWP-001',
          description: 'Pre-use inspection checklist for MIVAN working platforms before erecting or loading.',
          files: [form('checklists', 'MIVAN_Working_Platform_Pre-Inspection_Checklist.pdf', 'pdf', 47172)],
        },
        {
          id: 'ck-rccb',
          title: 'RCCB / ELCB Test Report',
          description: 'Test report for RCCB / ELCB trip time, sensitivity and function checks.',
          files: [form('checklists', 'RCCB_check_list.xlsx', 'xlsx', 11064)],
        },
        {
          id: 'ck-megger',
          title: 'Megger Value (Earth Pit) Checklist',
          description: 'Checklist to record earth-pit megger values against the acceptable limits.',
          files: [form('checklists', 'Megger_checklist.pdf', 'pdf', 82418)],
        },
        {
          id: 'ck-labour-camp',
          title: 'Labour Camp Inspection Checklist',
          description: 'Inspection checklist covering labour camp hygiene, fire safety and welfare.',
          files: [form('checklists', 'Labour_camp_inspection_Checklist.xlsx', 'xlsx', 11954)],
        },
      ],
    },
  ],
}

const audits: DownloadSection = {
  id: 'audits',
  name: 'Rapid Safety Audit Reports',
  folder: 'audits',
  navKey: 'downloads-audits',
  eyebrow: 'Downloads · Rapid Safety Audit Reports',
  description: 'Rapid safety audit forms for housekeeping and electrical checks.',
  groups: [
    {
      id: 'all',
      cards: [
        {
          id: 'aud-f29',
          title: 'Rapid Safety Audit – Housekeeping',
          formNumber: 'F-29-00',
          description: 'Rapid safety audit for housekeeping. Fill in the Excel file, or print the checklist and fill it in by hand.',
          files: [
            form('audits', 'CG-ORG-SFT-F-29-00_Rapid_Safety_Audit_Report_-_Housekeeping_1.xlsx', 'xlsx', 30725, { label: 'Working file' }),
            form('audits', 'Housekeeping_checklist.pdf', 'pdf', 577289, { label: 'Printable checklist' }),
          ],
        },
        {
          id: 'aud-f30',
          title: 'Rapid Safety Audit – Electrical',
          formNumber: 'F-30-00',
          description: 'Rapid safety audit for electrical installations, tools and temporary power.',
          files: [form('audits', 'CG-ORG-SFT-F-30-00_Rapid_Safety_Audit_Report_-_Electrical_2.xlsx', 'xlsx', 41333)],
        },
      ],
    },
  ],
}

const workerFitness: DownloadSection = {
  id: 'worker-fitness',
  name: 'Worker Fitness',
  folder: 'worker-fitness',
  navKey: 'downloads-worker-fitness',
  eyebrow: 'Downloads · Worker Fitness',
  description: 'Medical fitness screening forms used before workers are cleared for height work.',
  groups: [
    {
      id: 'all',
      cards: [
        {
          id: 'wf-f05',
          title: 'Acrophobia & Vertigo Test',
          formNumber: 'F-05-00',
          description: 'Fitness screening form for acrophobia and vertigo before working at height.',
          files: [form('worker-fitness', 'CG-ORG-SFT-F-05-00_Acrophobia_and_Vertigo_Test.pdf', 'pdf', 681406)],
        },
      ],
    },
  ],
}

const coshh: DownloadSection = {
  id: 'coshh',
  name: 'Hazardous Substances (COSHH)',
  folder: 'coshh',
  navKey: 'downloads-coshh',
  eyebrow: 'Downloads · Hazardous Substances (COSHH)',
  description: 'COSHH risk assessment soft copies for hazardous substances used on site.',
  groups: [
    {
      id: 'all',
      cards: [
        {
          id: 'coshh-sheet',
          title: 'COSHH Risk Assessment Sheet',
          description: 'Risk assessment sheet for hazardous substances covering exposure, controls and first aid.',
          files: [form('coshh', 'COSHH_ASSESSMENT_SHEET.xlsx', 'xlsx', 480342)],
        },
      ],
    },
  ],
}

const monthly: DownloadSection = {
  id: 'monthly',
  name: 'Monthly Reporting',
  folder: 'monthly',
  navKey: 'downloads-monthly',
  eyebrow: 'Downloads · Monthly Reporting',
  description: 'The monthly forms and score card, and past monthly safety performance reports.',
  groups: [
    {
      id: 'monthly-forms',
      title: 'Monthly Forms & Score Card',
      description: 'Files the safety team fills in every month.',
      cards: [
        {
          id: 'mon-f42',
          title: 'Monthly Project Safety Data Sheet – Dec 2026',
          formNumber: 'F-42-02',
          description: 'Monthly project safety data sheet for December 2026 with safety metrics and man-hours.',
          files: [
            form('monthly', 'CG-ORG-SFT-F-42-02_Monthly_Project_Safety_Data_Sheet_Dec.xlsm', 'xlsm', 1268253, {
              note: 'Click Enable Content after opening',
            }),
          ],
        },
        {
          id: 'mon-scorecard',
          title: 'Monthly Safety Performance Score Card – Dec 2026',
          description: 'Finalized monthly safety performance score card for December 2026.',
          files: [form('monthly', 'Finalized_Score_Card_Dec_26.xlsx', 'xlsx', 112167)],
        },
      ],
    },
    {
      id: 'monthly-archive',
      title: 'Monthly Safety Performance Reports',
      description: 'Past monthly reports, newest first.',
      archive: true,
      cards: [
        {
          id: 'aria-2026-11',
          title: 'Aria Monthly Safety Performance Report – November 2026',
          description: 'Monthly safety performance report deck for Aria, November 2026.',
          archive: { year: 2026, month: 11 },
          // The source deck has not been supplied yet, so no file is published: the card shows "Coming soon".
          files: [
            {
              fileName: 'Aria_Monthly_Safety_Performance_Report_-_Nov_26.pptx',
              type: 'pptx',
              sizeBytes: null,
              available: false,
              url: null,
            },
          ],
        },
      ],
    },
  ],
}

/** All Downloads sections, in the exact main-menu order: 1 → 6. */
export const downloadSections: DownloadSection[] = [
  workPermits,
  checklists,
  audits,
  workerFitness,
  coshh,
  monthly,
]

export const downloadSectionById = Object.fromEntries(downloadSections.map((section) => [section.id, section])) as Record<DownloadSectionId, DownloadSection>

export function downloadSectionForNavKey(navKey: string): DownloadSection | undefined {
  return downloadSections.find((section) => section.navKey === navKey)
}

interface TypeMeta {
  label: string
  tone: Tone
}

const FILE_TYPE_META: Record<DownloadFileType, TypeMeta> = {
  pdf: { label: 'PDF', tone: 'critical' },
  xlsx: { label: 'Excel', tone: 'success' },
  xlsm: { label: 'Excel macro-enabled', tone: 'warning' },
  pptx: { label: 'PowerPoint', tone: 'violet' },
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
