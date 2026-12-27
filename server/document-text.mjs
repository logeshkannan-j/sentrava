// Readable text from documents uploaded to Downloads: plain text / CSV, PDF, DOCX, XLSX and PPTX.
//
// No new dependency is needed. Office files are ZIP archives of XML, so Node's zlib inflates the parts and the
// text runs are read out of the XML. PDF text is read from the content streams (FlateDecode included) with the
// ToUnicode maps when the PDF carries them. Files that are only images or scans (or legacy binary Office
// formats) still keep their title, description and file name searchable; their bytes just have no text here.
import { inflateRawSync, inflateSync } from 'node:zlib'

export const MAX_EXTRACTED_TEXT = 200_000
const MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024
const MAX_ZIP_ENTRIES = 4000

function decodeTextBytes(buffer) {
  if (!buffer?.length) return ''
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le')
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buffer.length - 2)
    for (let index = 2; index + 1 < buffer.length; index += 2) {
      swapped[index - 2] = buffer[index + 1]
      swapped[index - 1] = buffer[index]
    }
    return swapped.toString('utf16le')
  }
  const start = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? 3 : 0
  return buffer.subarray(start).toString('utf8')
}

function utf16beToString(buffer) {
  const swapped = Buffer.allocUnsafe(buffer.length - (buffer.length % 2))
  for (let index = 0; index + 1 < buffer.length; index += 2) {
    swapped[index] = buffer[index + 1]
    swapped[index - 1] = buffer[index]
  }
  return swapped.toString('utf16le')
}

function cleanExtracted(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, ' ')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[ \u00A0]+/g, ' ')
    .replace(/ *\t */g, '\t')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_EXTRACTED_TEXT)
}

function codePoint(value, fallback = 32) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : String.fromCharCode(fallback)
}

function decodeXml(value) {
  return String(value ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => codePoint(decimal))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

// ---------- Simple ZIP reader (Office Open XML) ----------

function openZip(buffer) {
  let eocd = -1
  const earliest = Math.max(0, buffer.length - 65_557)
  for (let index = buffer.length - 22; index >= earliest; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) { eocd = index; break }
  }
  if (eocd < 0) return null
  const total = buffer.readUInt16LE(eocd + 10)
  const directoryOffset = buffer.readUInt32LE(eocd + 16)
  if (directoryOffset <= 0 || directoryOffset >= buffer.length) return null
  const entries = new Map()
  let cursor = directoryOffset
  for (let count = 0; count < Math.min(total, MAX_ZIP_ENTRIES) && cursor + 46 <= buffer.length; count += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break
    const method = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8').replace(/\\/g, '/')
    if (name && !name.endsWith('/')) entries.set(name, { method, compressedSize, uncompressedSize, localOffset })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  const read = (name) => {
    const entry = entries.get(name)
    if (!entry) return null
    if (entry.compressedSize > MAX_ZIP_ENTRY_BYTES || entry.uncompressedSize > MAX_ZIP_ENTRY_BYTES) return null
    const { localOffset } = entry
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) return null
    const nameLength = buffer.readUInt16LE(localOffset + 26)
    const extraLength = buffer.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + nameLength + extraLength
    const end = start + entry.compressedSize
    if (end > buffer.length) return null
    const compressed = buffer.subarray(start, end)
    try {
      if (entry.method === 0) return compressed
      if (entry.method === 8) return inflateRawSync(compressed, { maxOutputLength: MAX_ZIP_ENTRY_BYTES })
    } catch {
      return null
    }
    return null
  }
  return { entries, read }
}

// ---------- DOCX ----------

function extractDocx(buffer) {
  const zip = openZip(buffer)
  if (!zip) return ''
  const names = [...zip.entries.keys()]
    .filter((name) => /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(name))
    .sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)))
  const parts = []
  for (const name of names) {
    const xml = decodeTextBytes(zip.read(name) ?? Buffer.alloc(0))
    if (!xml) continue
    let text = ''
    const token = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<\/w:(?:p|tc)>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g
    let match
    while ((match = token.exec(xml))) {
      if (match[1] !== undefined) text += decodeXml(match[1])
      else if (match[0] === '</w:tc>') text += '\t'
      else if (match[0].startsWith('<w:tab')) text += '\t'
      else text += '\n'
    }
    parts.push(text)
  }
  return parts.join('\n')
}

// ---------- XLSX ----------

function xlsxSheets(zip) {
  const names = []
  const workbook = decodeTextBytes(zip.read('xl/workbook.xml') ?? Buffer.alloc(0))
  const rels = decodeTextBytes(zip.read('xl/_rels/workbook.xml.rels') ?? Buffer.alloc(0))
  const targets = new Map()
  for (const rel of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(rel[0])?.[1]
    const target = /\bTarget="([^"]+)"/.exec(rel[0])?.[1]
    if (id && target) targets.set(id, target)
  }
  let index = 0
  for (const sheet of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    index += 1
    const name = decodeXml(/\bname="([^"]*)"/.exec(sheet[0])?.[1] ?? `Sheet ${index}`)
    const relationId = /\br:id="([^"]+)"/.exec(sheet[0])?.[1] ?? ''
    let target = targets.get(relationId) ?? ''
    if (target && !target.startsWith('/') && !target.startsWith('xl/')) target = `xl/${target}`
    target = target.replace(/^\/+/, '')
    if (!target || !zip.entries.has(target)) target = `xl/worksheets/sheet${index}.xml`
    names.push({ name, path: target })
  }
  const listed = new Set(names.map((sheet) => sheet.path))
  const extras = [...zip.entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name) && !listed.has(name))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0))
  for (const path of extras) names.push({ name: `Sheet ${names.length + 1}`, path })
  return names
}

function parseSharedStrings(xml) {
  const values = []
  for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    let text = ''
    for (const piece of item[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) text += decodeXml(piece[1])
    values.push(text)
  }
  return values
}

function cellColumnIndex(reference) {
  const letters = /^([A-Z]+)/i.exec(reference)?.[1]?.toUpperCase() ?? ''
  let index = 0
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64)
  return index - 1
}

function extractXlsx(buffer) {
  const zip = openZip(buffer)
  if (!zip) return ''
  const shared = parseSharedStrings(decodeTextBytes(zip.read('xl/sharedStrings.xml') ?? Buffer.alloc(0)))
  const sections = []
  for (const sheet of xlsxSheets(zip)) {
    const xml = decodeTextBytes(zip.read(sheet.path) ?? Buffer.alloc(0))
    if (!xml) continue
    const rows = []
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = []
      for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cell[1] ?? ''
        const inner = cell[2] ?? ''
        const reference = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1] ?? ''
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? ''
        let value = ''
        if (type === 'inlineStr') {
          for (const piece of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) value += decodeXml(piece[1])
        } else {
          const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1]
          if (raw !== undefined) {
            value = decodeXml(raw)
            if (type === 's') value = shared[Number(value)] ?? ''
            else if (type === 'b') value = value === '1' ? 'TRUE' : 'FALSE'
          }
        }
        const column = reference ? cellColumnIndex(reference) : cells.length
        if (column >= 0 && column < 512) {
          while (cells.length < column) cells.push('')
          cells[column] = value
        }
      }
      const line = cells.join('\t').replace(/\t+$/, '')
      if (line.trim()) rows.push(line)
    }
    if (rows.length) sections.push(`${sheet.name}\n${rows.join('\n')}`)
  }
  return sections.join('\n\n')
}

// ---------- PPTX ----------

function extractPptx(buffer) {
  const zip = openZip(buffer)
  if (!zip) return ''
  const slides = [...zip.entries.keys()]
    .map((name) => ({ name, number: Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0) }))
    .filter((slide) => slide.number > 0)
    .sort((a, b) => a.number - b.number)
  const parts = []
  for (const slide of slides) {
    const xml = decodeTextBytes(zip.read(slide.name) ?? Buffer.alloc(0))
    if (!xml) continue
    let text = ''
    const token = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<\/a:p>|<a:br\b[^>]*\/>/g
    let match
    while ((match = token.exec(xml))) {
      if (match[1] !== undefined) text += decodeXml(match[1])
      else text += '\n'
    }
    if (text.trim()) parts.push(`Slide ${slide.number}\n${text}`)
  }
  return parts.join('\n\n')
}

// ---------- PDF ----------

function pdfStreams(raw) {
  const streams = []
  let from = 0
  while (from < raw.length) {
    const at = raw.indexOf('stream', from)
    if (at < 0) break
    const before = raw.slice(Math.max(0, at - 3), at)
    if (before === 'end' || (at > 0 && !/[\s>]/.test(raw[at - 1]))) { from = at + 6; continue }
    let start = at + 6
    if (raw[start] === '\r') start += 1
    if (raw[start] === '\n') start += 1
    const end = raw.indexOf('endstream', start)
    if (end < 0) break
    let dataEnd = end
    if (raw[dataEnd - 1] === '\n') dataEnd -= 1
    if (raw[dataEnd - 1] === '\r') dataEnd -= 1
    const objectStart = raw.lastIndexOf(' obj', at)
    const dict = raw.slice(objectStart >= 0 ? objectStart : Math.max(0, at - 3000), at)
    streams.push({ dict, data: Buffer.from(raw.slice(start, dataEnd), 'latin1') })
    from = end + 9
  }
  return streams
}

function decodePdfStream(stream) {
  if (/\/Subtype\s*\/Image\b|\/Subtype\s*\/XML\b|\/Type\s*\/Metadata\b/.test(stream.dict)) return null
  if (/\/Filter\s*(?:\[\s*)?\/FlateDecode\b/.test(stream.dict)) {
    try {
      return inflateSync(stream.data, { maxOutputLength: MAX_ZIP_ENTRY_BYTES }).toString('latin1')
    } catch {
      try {
        return inflateRawSync(stream.data, { maxOutputLength: MAX_ZIP_ENTRY_BYTES }).toString('latin1')
      } catch {
        return null
      }
    }
  }
  if (/\/Filter\b/.test(stream.dict)) return null
  return stream.data.toString('latin1')
}

function hexToUnicode(hex) {
  const clean = String(hex ?? '').replace(/[^0-9a-fA-F]/g, '')
  if (!clean) return ''
  if (clean.length <= 2) return String.fromCharCode(parseInt(clean, 16))
  const even = clean.length % 2 ? `${clean}0` : clean
  let out = ''
  for (let index = 0; index < even.length; index += 4) {
    const unit = even.slice(index, index + 4).padEnd(4, '0')
    out += String.fromCharCode(parseInt(unit, 16))
  }
  return out
}

function parseToUnicodeMap(text, cmap) {
  const add = (sourceHex, destination) => {
    const source = sourceHex.replace(/[^0-9a-fA-F]/g, '')
    if (!source || !destination) return
    cmap.set(`${source.length / 2}:${parseInt(source, 16)}`, destination)
  }
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) add(pair[1], hexToUnicode(pair[2]))
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    let rest = block[1]
    for (const item of rest.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g)) {
      const start = parseInt(item[1], 16)
      const end = parseInt(item[2], 16)
      const destinations = [...item[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((match) => hexToUnicode(match[1]))
      const bytes = item[1].length / 2
      for (let code = start; code <= end && code - start < 4096; code += 1) {
        const destination = destinations[code - start]
        if (destination !== undefined) cmap.set(`${bytes}:${code}`, destination)
      }
      rest = rest.replace(item[0], ' ')
    }
    for (const range of rest.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const start = parseInt(range[1], 16)
      const end = parseInt(range[2], 16)
      const base = hexToUnicode(range[3])
      if (!base) continue
      const bytes = range[1].length / 2
      const last = base.charCodeAt(base.length - 1)
      for (let code = start; code <= end && code - start < 4096; code += 1) {
        cmap.set(`${bytes}:${code}`, `${base.slice(0, -1)}${String.fromCharCode(last + (code - start))}`)
      }
    }
  }
}

function parseLiteralString(text, start) {
  const bytes = []
  let depth = 1
  let index = start + 1
  while (index < text.length) {
    const ch = text[index]
    if (ch === '\\') {
      index += 1
      const escaped = text[index]
      if (escaped === undefined) break
      if (escaped === 'n') { bytes.push(10); index += 1 }
      else if (escaped === 'r') { bytes.push(13); index += 1 }
      else if (escaped === 't') { bytes.push(9); index += 1 }
      else if (escaped === 'b') { bytes.push(8); index += 1 }
      else if (escaped === 'f') { bytes.push(12); index += 1 }
      else if (escaped === '(' || escaped === ')' || escaped === '\\') { bytes.push(escaped.charCodeAt(0)); index += 1 }
      else if (escaped === '\r' || escaped === '\n') {
        index += escaped === '\r' && text[index + 1] === '\n' ? 2 : 1
      } else if (/[0-7]/.test(escaped)) {
        let octal = escaped
        index += 1
        while (octal.length < 3 && /[0-7]/.test(text[index] ?? '')) { octal += text[index]; index += 1 }
        bytes.push(parseInt(octal, 8) & 0xff)
      } else { bytes.push(escaped.charCodeAt(0) & 0xff); index += 1 }
    } else if (ch === '(') {
      depth += 1
      bytes.push(40)
      index += 1
    } else if (ch === ')') {
      depth -= 1
      index += 1
      if (depth === 0) break
      bytes.push(41)
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff)
      index += 1
    }
  }
  return { bytes: Buffer.from(bytes), next: index }
}

function decodePdfString(bytes, cmap) {
  if (!bytes?.length) return ''
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return utf16beToString(bytes.subarray(2))
  if (cmap.map.size > 0) {
    let out = ''
    let index = 0
    while (index < bytes.length) {
      let matched = false
      for (const length of cmap.lengths) {
        if (index + length > bytes.length) continue
        let code = 0
        for (let offset = 0; offset < length; offset += 1) code = (code << 8) | bytes[index + offset]
        const value = cmap.map.get(`${length}:${code}`)
        if (value !== undefined) {
          out += value
          index += length
          matched = true
          break
        }
      }
      if (!matched) {
        const byte = bytes[index]
        if (byte >= 32 && byte !== 127) out += String.fromCharCode(byte)
        index += 1
      }
    }
    return out
  }
  let out = ''
  for (const byte of bytes) if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte !== 127)) out += String.fromCharCode(byte)
  return out
}

function extractPdfContentText(content, cmap) {
  let out = ''
  let operands = []
  const last = () => operands[operands.length - 1]
  const newline = () => { if (out && !out.endsWith('\n')) out += '\n' }
  const space = () => { if (out && !out.endsWith('\n') && !out.endsWith(' ')) out += ' ' }
  const show = (value) => {
    if (value === undefined) return
    if (Buffer.isBuffer(value)) out += decodePdfString(value, cmap)
    else if (Array.isArray(value)) {
      for (const item of value) {
        if (Buffer.isBuffer(item)) out += decodePdfString(item, cmap)
        else if (typeof item === 'number' && item <= -180) space()
      }
    }
  }
  const delimiter = /[\s()<>[\]{}/%]/
  let index = 0
  while (index < content.length) {
    const ch = content[index]
    if (ch === '%') {
      const end = content.indexOf('\n', index)
      index = end < 0 ? content.length : end + 1
      continue
    }
    if (/\s/.test(ch)) { index += 1; continue }
    if (ch === '(') {
      const parsed = parseLiteralString(content, index)
      operands.push(parsed.bytes)
      index = parsed.next
      continue
    }
    if (ch === '<') {
      if (content[index + 1] === '<') { index += 2; continue }
      const end = content.indexOf('>', index + 1)
      if (end < 0) break
      const hex = content.slice(index + 1, end).replace(/[^0-9a-fA-F]/g, '')
      operands.push(Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex'))
      index = end + 1
      continue
    }
    if (ch === '>') { index += 1; continue }
    if (ch === '[') { operands.push({ arrayStart: true }); index += 1; continue }
    if (ch === ']') {
      const items = []
      while (operands.length) {
        const item = operands.pop()
        if (item && typeof item === 'object' && item.arrayStart) break
        items.unshift(item)
      }
      operands.push(items)
      index += 1
      continue
    }
    if (ch === '{' || ch === '}' || ch === ')') { index += 1; continue }
    const start = index
    if (ch === '/') {
      index += 1
      while (index < content.length && !delimiter.test(content[index])) index += 1
      operands.push({ name: content.slice(start + 1, index) })
      continue
    }
    while (index < content.length && !delimiter.test(content[index])) index += 1
    const word = content.slice(start, index)
    if (!word) { index += 1; continue }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) { operands.push(Number(word)); continue }
    if (word === 'true' || word === 'false' || word === 'null') { operands.push(word); continue }
    if (word === 'Tj' || word === "'" || word === '"') {
      if (word === "'" || word === '"') newline()
      show(last())
    } else if (word === 'TJ') {
      show(last())
    } else if (word === 'Td' || word === 'TD') {
      const tx = Number(operands.at(-2))
      const ty = Number(operands.at(-1))
      if (Number.isFinite(ty) && Math.abs(ty) > 0.1) newline()
      else if (Number.isFinite(tx) && Math.abs(tx) > 0.5) space()
    } else if (word === 'T*') {
      newline()
    } else if (word === 'Tm') {
      const y = Number(operands.at(-1))
      if (Number.isFinite(y)) {
        if (out && !out.endsWith('\n')) {
          // A new text matrix on a different baseline is a new line; on the same baseline it continues the line.
          const previousY = extractPdfContentText.lastY
          if (previousY === undefined || Math.abs(y - previousY) > 2) newline()
          else space()
        }
        extractPdfContentText.lastY = y
      }
    }
    operands = []
  }
  return out
}

function extractPdfText(buffer) {
  const raw = buffer.toString('latin1')
  if (/\/Encrypt\b/.test(raw)) return ''
  const streams = pdfStreams(raw)
  const decoded = []
  for (const stream of streams) {
    const text = decodePdfStream(stream)
    if (text && text.length) decoded.push(text)
  }
  const cmap = { map: new Map(), lengths: [] }
  for (const text of decoded) if (/beginbf(?:char|range)/.test(text)) parseToUnicodeMap(text, cmap.map)
  cmap.lengths = [...new Set([...cmap.map.keys()].map((key) => Number(key.split(':')[0])))].filter((length) => Number.isInteger(length) && length > 0).sort((a, b) => a - b)
  let out = ''
  for (const text of decoded) {
    if (/beginbf(?:char|range)/.test(text) || !/T[jJ]/.test(text)) continue
    extractPdfContentText.lastY = undefined
    out += `${extractPdfContentText(text, cmap)}\n`
  }
  return out
}

// ---------- Entry point ----------

export function extractDocumentText(buffer, { fileName = '', mimeType = '' } = {}) {
  let data
  try {
    data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? '')
  } catch {
    data = Buffer.alloc(0)
  }
  const extension = String(fileName ?? '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''
  const mime = String(mimeType ?? '').toLowerCase()
  if (!data.length) return { text: '', readable: false, format: 'empty', note: 'The file is empty.' }

  try {
    if (['txt', 'csv', 'tsv', 'md', 'json', 'log', 'text'].includes(extension) || mime.startsWith('text/') || mime === 'application/json' || mime === 'application/csv') {
      const text = cleanExtracted(decodeTextBytes(data))
      return readingResult(text, 'text', 'No readable text was found in the file.')
    }
    if (extension === 'pdf' || mime === 'application/pdf') {
      return readingResult(cleanExtracted(extractPdfText(data)), 'pdf', 'This PDF has no readable text layer (it may be a scan or image).')
    }
    if (extension === 'docx' || mime.includes('wordprocessingml')) {
      return readingResult(cleanExtracted(extractDocx(data)), 'docx', 'The Word document could not be read as text.')
    }
    if (extension === 'xlsx' || extension === 'xlsm' || mime.includes('spreadsheetml') || mime.includes('macroenabled')) {
      return readingResult(cleanExtracted(extractXlsx(data)), 'xlsx', 'The spreadsheet could not be read as text.')
    }
    if (extension === 'pptx' || mime.includes('presentationml')) {
      return readingResult(cleanExtracted(extractPptx(data)), 'pptx', 'The presentation could not be read as text.')
    }
    if (['png', 'jpg', 'jpeg', 'webp'].includes(extension) || mime.startsWith('image/')) {
      return { text: '', readable: false, format: 'image', note: 'Images are stored, but their text is not read here.' }
    }
    if (['doc', 'xls', 'ppt'].includes(extension)) {
      return { text: '', readable: false, format: extension, note: `Legacy .${extension} files are stored, but their text could not be read here. Save the file as .${extension}x and upload it again to search its content.` }
    }
    if (extension === 'zip' || mime.includes('zip')) return { text: '', readable: false, format: 'zip', note: 'ZIP archives are stored, but their contents are not scanned.' }
    const sample = data.subarray(0, Math.min(data.length, 4096))
    let nulls = 0
    for (const byte of sample) if (byte === 0) nulls += 1
    if (sample.length && nulls < sample.length * 0.1) {
      const text = cleanExtracted(decodeTextBytes(data))
      if (text) return readingResult(text, 'text', '')
    }
  } catch {
    return { text: '', readable: false, format: extension || 'unknown', note: 'The file could not be read as text.' }
  }
  return { text: '', readable: false, format: extension || 'unsupported', note: 'This file type cannot be read as text here.' }
}

function readingResult(text, format, emptyNote) {
  const readable = Boolean(text)
  return { text, readable, format, note: readable ? '' : emptyNote }
}
