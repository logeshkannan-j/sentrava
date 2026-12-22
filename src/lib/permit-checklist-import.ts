import type { ChecklistItemInput } from './permit-types'

type Cell = string | number | boolean | Date | null | undefined

export interface ImportedChecklist {
  items: ChecklistItemInput[]
  /** Rows with nothing in the item column. */
  emptyRows: number
  /** Rows whose wording was already in the file (joined into one item). */
  duplicates: number
  issues: string[]
  columns: { item: string; section: string; mandatory: string }
}

export const MAX_UPLOAD_ITEMS = 200

/** Same rule as the server: lower-case words only, so wording differences in case or punctuation still match. */
export function normalizeChecklistText(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

const cellText = (value: Cell): string => {
  if (value === null || value === undefined) return ''
  // A date cell is a day on this computer's calendar; the UTC date can be the day before.
  if (value instanceof Date) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  return String(value).replace(/\s+/g, ' ').trim()
}

const ITEM_HEADER = /\b(item|items|statement|check ?points?|checklist|requirements?|descr\w*|compliance|question|activity|particulars?|criteria|parameters?)\b/i
const SERIAL_HEADER = /^(s\.?\s?no\.?|sl\.?\s?no\.?|sr\.?\s?no\.?|s\/no|sn|no\.?|#)$/i
const SERIAL_VALUE = /^([0-9]{1,3}(\.[0-9]{1,2})?[.)]?|[a-z][.)])$/i
const SECTION_HEADER = /\b(section|group|category|heading|area|part|topic)\b/i
const MANDATORY_HEADER = /\b(mandatory|required|critical|must|compulsory|essential)\b/i

/** "Y", "Yes", "True", "1", "✓", "Mandatory" → true. */
export function parseMandatory(value: Cell): boolean {
  if (value === true) return true
  if (typeof value === 'number') return value === 1
  const text = cellText(value).toLowerCase()
  return ['y', 'yes', 'true', '1', '✓', '✔', 'x', 'm', 'mandatory', 'required', 'must', 'critical'].includes(text)
}

const stripNumbering = (text: string) => text.replace(/^\(?([0-9]{1,3}|[a-z]|[ivx]{1,5})[.)]\s+(?=\S)/i, '').replace(/^[0-9]{1,3}[.)]\s+(?=\S)/, '').trim()
const sentenceCase = (text: string) => { const clean = text.replace(/:$/, '').trim(); return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() }

/** Turns spreadsheet rows into checklist items. Finds the header row; without one, the longest text column is the item. */
export function rowsToChecklist(rows: Cell[][]): ImportedChecklist {
  const issues: string[] = []
  const clean = rows.map((row) => (Array.isArray(row) ? row : []))
  let headerIndex = -1
  let itemCol = -1
  let sectionCol = -1
  let mandatoryCol = -1
  let serialCol = -1
  for (let index = 0; index < Math.min(clean.length, 12); index += 1) {
    const cells = clean[index].map(cellText)
    // A title row ("LABOUR CAMP INSPECTION CHECKLIST") is not a header: a header has at least two headings.
    if (cells.filter(Boolean).length < 2) continue
    const serial = cells.findIndex((cell) => SERIAL_HEADER.test(cell))
    let item = serial >= 0 ? -1 : cells.findIndex((cell) => cell.length > 0 && cell.length <= 40 && ITEM_HEADER.test(cell) && !MANDATORY_HEADER.test(cell))
    if (item < 0 && serial < 0) continue
    headerIndex = index
    serialCol = serial
    sectionCol = cells.findIndex((cell, column) => column !== item && column !== serial && cell.length <= 40 && SECTION_HEADER.test(cell))
    mandatoryCol = cells.findIndex((cell, column) => column !== item && column !== serial && cell.length <= 40 && MANDATORY_HEADER.test(cell))
    if (item < 0) {
      // A numbered table: the item is the column with the most text in the numbered rows.
      let bestLength = 0
      for (let column = 0; column < cells.length; column += 1) {
        if (column === serial || column === sectionCol || column === mandatoryCol) continue
        const total = clean.slice(index + 1).reduce((sum, row) => sum + (SERIAL_VALUE.test(cellText(row[serial])) ? cellText(row[column]).length : 0), 0)
        if (total > bestLength) { item = column; bestLength = total }
      }
    }
    itemCol = item
    break
  }
  if (headerIndex >= 0 && itemCol < 0) return { items: [], emptyRows: 0, duplicates: 0, issues: ['No checklist items were found. Put each requirement on its own row under an "Item" heading.'], columns: { item: '', section: '', mandatory: '' } }
  if (itemCol < 0) {
    // No header: the item is the column with the most text; a column of Y/N values is the mandatory flag.
    const width = Math.max(0, ...clean.map((row) => row.length))
    let best = -1
    let bestLength = 0
    for (let column = 0; column < width; column += 1) {
      const total = clean.reduce((sum, row) => sum + cellText(row[column]).length, 0)
      if (total > bestLength) { best = column; bestLength = total }
    }
    itemCol = best
    for (let column = 0; column < width; column += 1) {
      if (column === itemCol) continue
      const values = clean.map((row) => cellText(row[column]).toLowerCase()).filter(Boolean)
      if (values.length && values.every((value) => /^(y|n|yes|no|true|false|0|1)$/.test(value))) { mandatoryCol = column; break }
    }
  }
  if (itemCol < 0) return { items: [], emptyRows: 0, duplicates: 0, issues: ['The file has no text to read.'], columns: { item: '', section: '', mandatory: '' } }

  const header = headerIndex >= 0 ? clean[headerIndex].map(cellText) : []
  const items: ChecklistItemInput[] = []
  const seen = new Map<string, number>()
  let emptyRows = 0
  let duplicates = 0
  let currentSection = ''
  let tooLong = 0
  let otherRows = 0
  let subItemsAllowed = false
  for (let index = headerIndex + 1; index < clean.length; index += 1) {
    const row = clean[index]
    const filled = row.map(cellText).filter(Boolean)
    const numbered = serialCol >= 0 && SERIAL_VALUE.test(cellText(row[serialCol]))
    if (serialCol >= 0 && !numbered && !cellText(row[itemCol])) {
      // In a numbered list, a row with no number and no item is a heading (kept when items follow) or a signature line (left out).
      const only = filled.length === 1 ? filled[0] : ''
      if (filled.length) subItemsAllowed = false
      if (only && only.length <= 60 && /[a-z]/i.test(only) && clean.slice(index + 1).some((next) => cellText(next[itemCol]))) currentSection = sentenceCase(only)
      else if (filled.length) otherRows += 1
      else emptyRows += 1
      continue
    }
    // Un-numbered rows count as items only under a numbered group heading; elsewhere they are totals or signatures.
    if (serialCol >= 0 && !numbered && !subItemsAllowed) { otherRows += 1; continue }
    if (numbered && cellText(row[itemCol])) {
      // A numbered row followed by un-numbered sub-items ("i.", "ii.") is a group heading for them.
      const following = clean.slice(index + 1).find((next) => next.some((cell) => cellText(cell)))
      if (following && !SERIAL_VALUE.test(cellText(following[serialCol])) && cellText(following[itemCol])) {
        currentSection = sentenceCase(stripNumbering(cellText(row[itemCol])).slice(0, 80))
        subItemsAllowed = true
        continue
      }
    }
    const rawText = cellText(row[itemCol])
    if (!rawText) { emptyRows += 1; continue }
    // A row with only a short heading (e.g. "CARPENTRY" or "Before entry:") starts a new section.
    if (sectionCol < 0 && filled.length === 1 && rawText.length <= 60 && (rawText === rawText.toUpperCase() || rawText.endsWith(':')) && /[a-z]/i.test(rawText)) {
      currentSection = sentenceCase(rawText)
      continue
    }
    const text = stripNumbering(rawText)
    if (text.length < 3) { emptyRows += 1; continue }
    if (text.length > 400) { tooLong += 1; continue }
    const section = (sectionCol >= 0 ? cellText(row[sectionCol]) : currentSection).slice(0, 80)
    const mandatory = mandatoryCol >= 0 ? parseMandatory(row[mandatoryCol]) : false
    const key = normalizeChecklistText(text)
    if (seen.has(key)) {
      duplicates += 1
      if (mandatory) items[seen.get(key)!].mandatory = true
      continue
    }
    seen.set(key, items.length)
    items.push({ section, text, mandatory })
  }
  if (otherRows) issues.push(`${otherRows} ${otherRows === 1 ? 'row without a number was' : 'rows without a number were'} left out (for example signature lines).`)
  if (tooLong) issues.push(`${tooLong} ${tooLong === 1 ? 'row was' : 'rows were'} longer than 400 characters and left out.`)
  if (items.length > MAX_UPLOAD_ITEMS) issues.push(`Only the first ${MAX_UPLOAD_ITEMS} items can be uploaded at once.`)
  if (!items.length) issues.push('No checklist items were found. Put each requirement on its own row under an "Item" heading.')
  if (mandatoryCol < 0 && items.length) issues.push('No "Mandatory" column was found, so every item is optional. You can tick mandatory items below.')
  return {
    items: items.slice(0, MAX_UPLOAD_ITEMS), emptyRows, duplicates, issues,
    columns: {
      item: header[itemCol] || `Column ${itemCol + 1}`,
      section: sectionCol >= 0 ? header[sectionCol] || `Column ${sectionCol + 1}` : '',
      mandatory: mandatoryCol >= 0 ? header[mandatoryCol] || `Column ${mandatoryCol + 1}` : '',
    },
  }
}

/** CSV with commas, semicolons or tabs; quoted values may contain line breaks. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\ufeff/, '')
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const counts = [',', ';', '\t'].map((delimiter) => ({ delimiter, count: firstLine.split(delimiter).length - 1 }))
  const delimiter = counts.sort((a, b) => b.count - a.count)[0].count > 0 ? counts[0].delimiter : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index += 1 } else if (char === '"') quoted = false
      else field += char
      continue
    }
    if (char === '"' && field === '') { quoted = true; continue }
    if (char === delimiter) { row.push(field); field = ''; continue }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1
      row.push(field); rows.push(row); row = []; field = ''
      continue
    }
    field += char
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}

export async function readChecklistFile(file: File): Promise<ImportedChecklist> {
  const name = file.name.toLowerCase()
  if (file.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MB. Keep only the checklist sheet and try again.')
  if (name.endsWith('.csv') || name.endsWith('.txt') || file.type === 'text/csv') return rowsToChecklist(parseCsv(await file.text()))
  if (name.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser')
    const rows = await readSheet(file)
    return rowsToChecklist(rows as Cell[][])
  }
  if (name.endsWith('.xls')) throw new Error('Old .xls files cannot be read. Open the file in Excel, choose Save As → Excel Workbook (.xlsx), then upload it again.')
  throw new Error('Choose an Excel file (.xlsx) or a CSV file.')
}

/** What the server will do when the file is added to the current checklist. */
export function previewMerge(current: ChecklistItemInput[], incoming: ChecklistItemInput[]) {
  const known = new Set(current.map((item) => normalizeChecklistText(item.text)))
  const added = incoming.filter((item) => !known.has(normalizeChecklistText(item.text)))
  return { added: added.length, skipped: incoming.length - added.length, total: current.length + added.length }
}

const csvCell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)

/** Rows for a sample file people can fill in Excel and upload again. */
export function sampleChecklistRows(type: string, items: ChecklistItemInput[] = []): string[][] {
  const rows: string[][] = [['Section', 'Item', 'Mandatory (Y/N)']]
  const examples = items.length
    ? items.slice(0, 6).map((item) => [item.section || type, item.text, item.mandatory ? 'Y' : 'N'])
    : [
      ['Before work starts', 'A toolbox talk is given to everyone on the permit.', 'Y'],
      ['Before work starts', 'The work area is barricaded with warning signs.', 'Y'],
      ['Equipment', 'Tools are inspected and have a valid inspection tag.', 'N'],
    ]
  rows.push(...examples, ['Company rules', 'Write your own requirement here, one per row.', 'N'])
  return rows
}

/** The same sample as a CSV file. */
export function sampleChecklistCsv(type: string, items: ChecklistItemInput[] = []): string {
  return `\ufeff${sampleChecklistRows(type, items).map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}
