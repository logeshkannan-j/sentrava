// The built-in Downloads files from shared/downloads-catalogue.json, ready for Biggie to search and
// hand over: each available file gets its public URL and its readable text extracted once, cached in
// memory. Uploaded project documents stay separate in SQLite / cloud storage.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractDocumentText } from './document-text.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CATALOGUE_PATH = resolve(root, 'shared/downloads-catalogue.json')
export const BUILTIN_DOCUMENT_PREFIX = 'downloads:'

const MIME_BY_TYPE = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

let cached = null

/** All available built-in Downloads files with extracted text, loaded once per server process. */
export function builtinDownloadDocuments() {
  if (cached) return cached
  let catalogue
  try {
    catalogue = JSON.parse(readFileSync(CATALOGUE_PATH, 'utf8'))
  } catch (error) {
    console.warn('Could not read shared/downloads-catalogue.json for Biggie:', error?.message ?? error)
    cached = []
    return cached
  }
  const documents = []
  for (const section of catalogue.sections ?? []) {
    for (const group of section.groups ?? []) {
      for (const card of group.cards ?? []) {
        for (const file of card.files ?? []) {
          if (file?.sizeBytes === null || file?.sizeBytes === undefined) continue
          const relativeUrl = `/downloads/${section.folder}/${file.fileName}`
          const absolutePath = resolve(root, 'public', relativeUrl.slice(1))
          if (!existsSync(absolutePath)) continue
          const mimeType = MIME_BY_TYPE[file.type] ?? 'application/octet-stream'
          let bytes
          let extraction
          try {
            bytes = readFileSync(absolutePath)
            extraction = extractDocumentText(bytes, { fileName: file.fileName, mimeType })
          } catch (error) {
            console.warn(`Could not read built-in Downloads file ${file.fileName} for Biggie:`, error?.message ?? error)
            continue
          }
          const title = file.label ? `${card.title} — ${file.label}` : card.title
          documents.push({
            id: `${BUILTIN_DOCUMENT_PREFIX}${card.id}:${file.fileName}`,
            builtin: true,
            sectionId: section.id,
            title,
            description: card.description ?? '',
            fileName: file.fileName,
            mimeType,
            sizeBytes: bytes.length,
            formNumber: card.formNumber ?? '',
            url: relativeUrl,
            createdAt: '',
            text: extraction.text ?? '',
            textFormat: extraction.format ?? '',
            textNote: extraction.note ?? '',
          })
        }
      }
    }
  }
  cached = documents
  return cached
}
