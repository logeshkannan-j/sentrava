// Readable text extracted from documents uploaded to Downloads. Fixtures are built in memory (no network, no extra packages).
import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateRawSync, deflateSync } from 'node:zlib'
import { extractDocumentText, MAX_EXTRACTED_TEXT } from './document-text.mjs'

/** Minimal ZIP writer for DOCX/XLSX/PPTX fixtures: deflated entries, central directory and EOCD. */
function zip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  const entries = Object.entries(files)
  for (const [name, content] of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const compressed = deflateRawSync(raw)
    const checksum = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    locals.push(local, nameBytes, compressed)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + compressed.length
  }
  const localPart = Buffer.concat(locals)
  const centralPart = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralPart.length, 12)
  eocd.writeUInt32LE(localPart.length, 16)
  return Buffer.concat([localPart, centralPart, eocd])
}

/** Minimal PDF with plain or FlateDecode-compressed content streams. */
function pdf(...streams) {
  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')]
  streams.forEach((stream, index) => {
    const content = typeof stream === 'string' ? stream : stream.content
    const raw = Buffer.from(content, 'latin1')
    const compressed = typeof stream === 'object' && stream.flate
    const data = compressed ? deflateSync(raw) : raw
    parts.push(Buffer.from(`${index + 1} 0 obj\n<< ${compressed ? '/Filter /FlateDecode ' : ''}/Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream\nendobj\n', 'latin1'))
  })
  parts.push(Buffer.from('%%EOF\n', 'latin1'))
  return Buffer.concat(parts)
}

test('plain text and CSV files, with UTF-8 BOM, UTF-16 BOM and fallback for unknown extensions', () => {
  const report = extractDocumentText(
    Buffer.from('\nMonthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180\n', 'utf8'),
    { fileName: 'monthly-report.txt', mimeType: 'text/plain' },
  )
  assert.equal(report.readable, true)
  assert.equal(report.format, 'text')
  assert.equal(report.note, '')
  assert.equal(report.text, 'Monthly Safety Report - November 2026\nTotal observations: 200\nClosed: 180')

  const csv = extractDocumentText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Item,Required\nGas test,Yes\nFire watch,Yes\n', 'utf8')]), { fileName: 'hot-work.csv', mimeType: 'text/csv' })
  assert.equal(csv.text, 'Item,Required\nGas test,Yes\nFire watch,Yes')

  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Gondola daily checklist\nAnchors checked', 'utf16le')])
  assert.equal(extractDocumentText(utf16, { fileName: 'gondola.csv', mimeType: 'text/csv' }).text, 'Gondola daily checklist\nAnchors checked')

  const fallback = extractDocumentText(Buffer.from('Training sessions: 14\nToolbox talks: 32', 'utf8'), { fileName: 'notes.data', mimeType: 'application/octet-stream' })
  assert.equal(fallback.readable, true)
  assert.equal(fallback.format, 'text')
  assert.match(fallback.text, /Toolbox talks: 32/)

  const empty = extractDocumentText(Buffer.alloc(0), { fileName: 'empty.txt', mimeType: 'text/plain' })
  assert.deepEqual(empty, { text: '', readable: false, format: 'empty', note: 'The file is empty.' })

  const blank = extractDocumentText(Buffer.from('  \n\t ', 'utf8'), { fileName: 'blank.txt', mimeType: 'text/plain' })
  assert.equal(blank.readable, false)
  assert.equal(blank.text, '')
  assert.equal(blank.note, 'No readable text was found in the file.')

  const long = extractDocumentText(Buffer.alloc(250_000, 'a'), { fileName: 'long.txt', mimeType: 'text/plain' })
  assert.equal(long.text.length, MAX_EXTRACTED_TEXT)
  assert.equal(long.readable, true)
})

test('DOCX: paragraphs, tables, headers and decoded XML entities', () => {
  const docx = zip({
    'word/document.xml': '<?xml version="1.0"?><w:document><w:body>'
      + '<w:p><w:r><w:t>Incident Investigation Report</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>Root cause: missing edge protection &amp; anchor point</w:t></w:r></w:p>'
      + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Finding</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Fall from height</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
      + '</w:body></w:document>',
    'word/header1.xml': '<w:hdr><w:p><w:r><w:t>SANTRA header</w:t></w:r></w:p></w:hdr>',
    'docProps/core.xml': '<cp:coreProperties><dc:title>Ignored metadata title</dc:title></cp:coreProperties>',
  })
  const result = extractDocumentText(docx, {
    fileName: 'investigation.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
  assert.equal(result.readable, true)
  assert.equal(result.format, 'docx')
  assert.equal(result.note, '')
  assert.match(result.text, /^Incident Investigation Report\n/)
  assert.match(result.text, /Root cause: missing edge protection & anchor point/)
  assert.match(result.text, /Finding/)
  assert.match(result.text, /Fall from height/)
  assert.match(result.text, /SANTRA header/)
  assert.doesNotMatch(result.text, /Ignored metadata title/)

  const unreadable = extractDocumentText(Buffer.from('not a zip', 'utf8'), { fileName: 'broken.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  assert.equal(unreadable.readable, false)
  assert.equal(unreadable.format, 'docx')
  assert.equal(unreadable.note, 'The Word document could not be read as text.')
})

test('XLSX: shared strings, inline strings, numbers and every sheet with its name', () => {
  const xlsx = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Training" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Total observations</t></si><si><t>200</t></si><si><t>Closed</t></si><si><t>180</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
      + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>180</v></c></row>'
      + '<row r="3"><c r="A3" t="inlineStr"><is><t>Average manpower</t></is></c><c r="B3"><v>140</v></c></row>'
      + '</sheetData></worksheet>',
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Toolbox talks</t></is></c><c r="B1"><v>32</v></c></row></sheetData></worksheet>',
  })
  const result = extractDocumentText(xlsx, {
    fileName: 'monthly-report.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  assert.equal(result.readable, true)
  assert.equal(result.format, 'xlsx')
  assert.equal(result.note, '')
  assert.match(result.text, /Summary\nTotal observations\t200\nClosed\t180\nAverage manpower\t140/)
  assert.match(result.text, /Training\nToolbox talks\t32/)
})

test('PPTX: slide text in slide order', () => {
  const pptx = zip({
    'ppt/slides/slide1.xml': '<p:sld><p:cSld><p:spTree><p:sp><p:txBody>'
      + '<a:p><a:r><a:t>Monthly Safety Highlights</a:t></a:r></a:p>'
      + '<a:p><a:r><a:t>Closed 180 of 200 observations</a:t></a:r></a:p>'
      + '</p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    'ppt/slides/slide2.xml': '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Training sessions: 14</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
  })
  const result = extractDocumentText(pptx, {
    fileName: 'highlights.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  })
  assert.equal(result.readable, true)
  assert.equal(result.format, 'pptx')
  assert.match(result.text, /^Slide 1\nMonthly Safety Highlights\nClosed 180 of 200 observations\n\nSlide 2\nTraining sessions: 14$/)
})

test('PDF: text operators, literal and hex strings, line breaks, FlateDecode and ToUnicode maps', () => {
  const plain = extractDocumentText(
    pdf({ content: 'BT /F1 12 Tf 72 720 Td (Monthly Safety Report November 2026) Tj 0 -16 Td (Total observations: 200) Tj ET' }),
    { fileName: 'report.pdf', mimeType: 'application/pdf' },
  )
  assert.equal(plain.readable, true)
  assert.equal(plain.format, 'pdf')
  assert.equal(plain.note, '')
  assert.match(plain.text, /Monthly Safety Report November 2026\nTotal observations: 200/)

  const compressed = extractDocumentText(
    pdf(
      { content: 'BT (Closed: 180) Tj T* <547261696e696e67> Tj ET', flate: true },
      { content: 'q 1 0 0 1 0 0 cm Q', flate: true },
    ),
    { fileName: 'report-compressed.pdf', mimeType: 'application/pdf' },
  )
  assert.equal(compressed.readable, true)
  assert.equal(compressed.text, 'Closed: 180\nTraining')

  // ToUnicode CMap: two-byte codes 0x0001 and 0x0002 map to "Hi".
  const mapped = extractDocumentText(
    pdf(
      'begincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n2 beginbfchar\n<0001> <0048>\n<0002> <0069>\nendbfchar\nendcmap',
      { content: 'BT <00010002> Tj ET', flate: true },
    ),
    { fileName: 'mapped.pdf', mimeType: 'application/pdf' },
  )
  assert.equal(mapped.readable, true)
  assert.equal(mapped.text, 'Hi')

  const scan = extractDocumentText(pdf(), { fileName: 'October_scan.pdf', mimeType: 'application/pdf' })
  assert.deepEqual(scan, {
    text: '', readable: false, format: 'pdf',
    note: 'This PDF has no readable text layer (it may be a scan or image).',
  })

  const encrypted = extractDocumentText(
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /Standard /Encrypt 2 0 R >>\nstream\nBT (Secret totals: 999) Tj ET\nendstream\n%%EOF\n', 'latin1'),
    { fileName: 'protected.pdf', mimeType: 'application/pdf' },
  )
  assert.equal(encrypted.readable, false)
  assert.equal(encrypted.text, '')
  assert.equal(encrypted.note, 'This PDF has no readable text layer (it may be a scan or image).')
})

test('images, legacy Office files, ZIP archives and unsupported types keep a clear note and no invented text', () => {
  const png = extractDocumentText(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), { fileName: 'site-photo.png', mimeType: 'image/png' })
  assert.deepEqual(png, { text: '', readable: false, format: 'image', note: 'Images are stored, but their text is not read here.' })

  for (const extension of ['doc', 'xls', 'ppt']) {
    const legacy = extractDocumentText(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]), { fileName: `old.${extension}`, mimeType: 'application/octet-stream' })
    assert.equal(legacy.readable, false)
    assert.equal(legacy.format, extension)
    assert.equal(legacy.text, '')
    assert.match(legacy.note, new RegExp(`Legacy \\.${extension} files are stored`))
    assert.match(legacy.note, new RegExp(`Save the file as \\.${extension}x`))
  }

  const archive = extractDocumentText(Buffer.from('PK\u0003\u0004 zip bytes', 'latin1'), { fileName: 'evidence.zip', mimeType: 'application/zip' })
  assert.deepEqual(archive, { text: '', readable: false, format: 'zip', note: 'ZIP archives are stored, but their contents are not scanned.' })

  const unknown = extractDocumentText(Buffer.from([0, 0, 0, 1, 0, 2]), { fileName: 'model.dwg', mimeType: 'application/octet-stream' })
  assert.equal(unknown.readable, false)
  assert.equal(unknown.text, '')
  assert.equal(unknown.format, 'dwg')
  assert.equal(unknown.note, 'This file type cannot be read as text here.')
})
