import { mkdir, writeFile } from 'node:fs/promises'
import { ZipWriter, BlobWriter, TextReader, Uint8ArrayReader } from '@zip.js/zip.js'

const contentNs = 'http://schemas.openxmlformats.org/package/2006/content-types'
const packageNs = 'http://schemas.openxmlformats.org/package/2006/relationships'
const relationNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const wordNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relationships = (...entries) => '<Relationships xmlns="' + packageNs + '">' + entries.map(([type, target], index) =>
  '<Relationship Id="rId' + (index + 1) + '" Type="' + relationNs + '/' + type + '" Target="' + target + '"/>').join('') + '</Relationships>'
const types = (parts) => '<Types xmlns="' + contentNs + '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
  parts.map(([part, type]) => '<Override PartName="/' + part + '" ContentType="application/vnd.openxmlformats-officedocument.' + (type === 'drawing' ? 'drawingml.drawing' : type) + '+xml"/>').join('') + '</Types>'
const paragraph = (text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
const wordParts = [
  ['word/document.xml', 'wordprocessingml.document.main'],
  ['word/header1.xml', 'wordprocessingml.header'],
  ['word/footer1.xml', 'wordprocessingml.footer'],
]
export const wordSample = {
  '[Content_Types].xml': types(wordParts),
  '_rels/.rels': relationships(['officeDocument', 'word/document.xml']),
  'word/_rels/document.xml.rels': relationships(['header', 'header1.xml'], ['footer', 'footer1.xml']),
  'word/document.xml': '<w:document xmlns:w="' + wordNs + '" xmlns:r="' + relationNs + '"><w:body>' +
    ['Laporan dummy &amp; contoh', 'Nama: {{ nama }}', '{%p for item in temuan %}', '{{ loop.index }}. {{ item.judul }}', '{%p endfor %}'].map(paragraph).join('') +
    '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:tc>' +
    paragraph('{#barang}{nama_barang}') + '</w:tc><w:tc>' + paragraph('{jumlah}{/barang}') +
    '</w:tc></w:tr></w:tbl><w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/></w:sectPr></w:body></w:document>',
  'word/header1.xml': '<w:hdr xmlns:w="' + wordNs + '">' + paragraph('Nomor: {{ nomor }}') + '</w:hdr>',
  'word/footer1.xml': '<w:ftr xmlns:w="' + wordNs + '">' + paragraph('Tanggal: {{ tanggal }}') + '</w:ftr>',
}

const text = (ref, value) => '<c r="' + ref + '" t="inlineStr"><is><t>' + value + '</t></is></c>'
const row = (number, ...cells) => '<row r="' + number + '">' + cells.join('') + '</row>'
const sheet = (content, extras = '') => '<worksheet xmlns="' + sheetNs + '" xmlns:r="' + relationNs + '"><sheetData>' + content + '</sheetData>' + extras + '</worksheet>'
const validation = (ref, formula) => '<dataValidation type="list" sqref="' + ref + '"><formula1>' + formula + '</formula1></dataValidation>'
export const workbookSample = {
  '[Content_Types].xml': types([
    ['xl/workbook.xml', 'spreadsheetml.sheet.main'], ['xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet'],
    ['xl/worksheets/sheet2.xml', 'spreadsheetml.worksheet'], ['xl/styles.xml', 'spreadsheetml.styles'],
    ['xl/drawings/drawing1.xml', 'drawing'],
  ]),
  '_rels/.rels': relationships(['officeDocument', 'xl/workbook.xml']),
  'xl/workbook.xml': '<workbook xmlns="' + sheetNs + '" xmlns:r="' + relationNs + '"><sheets><sheet name="Form" sheetId="1" r:id="rId1"/><sheet name="Daftar Opsi" sheetId="2" r:id="rId2"/></sheets>' +
    '<definedNames><definedName name="Divisi">\'Daftar Opsi\'!$A$1:$A$2</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Form!$A$1:$F$12</definedName></definedNames></workbook>',
  'xl/_rels/workbook.xml.rels': relationships(['worksheet', 'worksheets/sheet1.xml'], ['worksheet', 'worksheets/sheet2.xml'], ['styles', 'styles.xml']),
  'xl/styles.xml': '<styleSheet xmlns="' + sheetNs + '"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': sheet([
    row(1, text('A1', 'Nama'), text('F1', '{{ referensi }}')),
    row(2, text('A2', 'Tanggal')),
    row(4, text('A4', '☐ Survei'), text('B4', '☐ Instalasi')),
    row(6, text('A6', 'Barang'), text('B6', 'Jumlah'), text('C6', 'Subtotal')),
    row(7, '<c r="A7" s="0"/>', '<c r="B7" s="0"/>', '<c r="C7" s="0"><f>B7*10</f></c>'),
    row(8, text('A8', 'Total'), '<c r="C8"><f>SUM(C7:C7)</f></c>'),
  ].join(''), '<mergeCells count="3"><mergeCell ref="B1:D1"/><mergeCell ref="B2:B3"/><mergeCell ref="E2:F3"/></mergeCells>' +
    '<conditionalFormatting sqref="C7:C8"><cfRule type="expression" priority="1"><formula>C7&gt;100</formula></cfRule></conditionalFormatting>' +
    '<dataValidations count="3">' + validation('D1', '"Ya,Tidak"') + validation('F3', "'Daftar Opsi'!$A$1:$A$2") + validation('F5', 'Divisi') + '</dataValidations>' +
    '<headerFooter><oddHeader>DocuFill dummy</oddHeader><oddFooter>Halaman &amp;P</oddFooter></headerFooter><drawing r:id="rId1"/>'),
  'xl/worksheets/_rels/sheet1.xml.rels': relationships(['drawing', '../drawings/drawing1.xml']),
  'xl/drawings/_rels/drawing1.xml.rels': relationships(['image', '../media/logo.png']),
  'xl/drawings/drawing1.xml': '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + relationNs + '">' +
    '<xdr:oneCellAnchor><xdr:from><xdr:col>7</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="304800" cy="304800"/>' +
    '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Logo dummy"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>' +
    '<xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>',
  'xl/media/logo.png': Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAABeSURBVEhL7Y1BCoAwAMP29P1cL56SwypUFFwhl9DSMeY8HkWijUQbiTYSbSQu7ob7Hx3Qk2VPIh2mPQkM03D/nQN6suxJpMO0J4FhGu73gcL9+wc1JNpItJFoI1HmBBrMjHRNKrBNAAAAAElFTkSuQmCC', 'base64')),
  'xl/worksheets/sheet2.xml': sheet(row(1, text('A1', 'Finance')) + row(2, text('A2', 'IT'))),
}

export async function createZip(parts) {
  const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false })
  for (const [name, value] of Object.entries(parts)) {
    await writer.add(name, typeof value === 'string' ? new TextReader(value) : new Uint8ArrayReader(value), { lastModDate: new Date('2025-01-01T00:00:00Z'), useWebWorkers: false })
  }
  return writer.close()
}

export async function writeSamples() {
  const directory = new URL('../samples/', import.meta.url)
  await mkdir(directory, { recursive: true })
  for (const [name, parts] of [['laporan-dummy.docx', wordSample], ['form-dummy.xlsx', workbookSample]]) {
    const archive = await createZip(parts)
    await writeFile(new URL(name, directory), new Uint8Array(await archive.arrayBuffer()))
  }
}
