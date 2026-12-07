import { children, elements, resolvePart } from './package.js'

const cellPattern = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i
const checkboxPattern = /[☐☑☒□■]|\[\s?[xX ]?\s?\]/
const placeholderPattern = /{{\s*([A-Za-z][A-Za-z0-9_]*)\s*}}/g

function columnNumber(column) {
  return [...column.toUpperCase()].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0)
}

function columnName(number) {
  let name = ''
  while (number > 0) {
    number--
    name = String.fromCharCode(65 + number % 26) + name
    number = Math.floor(number / 26)
  }
  return name
}

function address(text) {
  const match = text?.match(cellPattern)
  if (!match) return undefined
  const column = columnNumber(match[1])
  const row = Number(match[2])
  if (column > 16384 || row > 1048576) return undefined
  return { column, row, ref: match[1].toUpperCase() + row }
}

function range(text) {
  const [first, last = first, extra] = (text ?? '').split(':')
  const start = address(first)
  const end = address(last)
  if (extra || !start || !end || start.row > end.row || start.column > end.column) return undefined
  return { start, end }
}

function contains({ start, end }, cell) {
  return cell.row >= start.row && cell.row <= end.row && cell.column >= start.column && cell.column <= end.column
}

function getSheet(name, xml, shared) {
  const cells = new Map()
  const rows = new Map()
  const attributes = (name) => elements(xml, name)
  const merges = attributes('mergeCell').map((item) => range(item.getAttribute('ref'))).filter(Boolean)
  for (const cell of children(attributes('sheetData')[0], 'row').flatMap((row) => children(row, 'c'))) {
    const point = address(cell.getAttribute('r'))
    if (!point) continue
    const type = cell.getAttribute('t')
    const value = children(cell, 'v')[0]?.textContent ?? ''
    const text = type === 's' && /^\d+$/.test(value) ? shared[Number(value)] ?? '' :
      type === 'inlineStr' ? elements(cell, 't').map((item) => item.textContent).join('') : value
    const item = { ...point, text, formula: children(cell, 'f')[0]?.textContent, styled: cell.hasAttribute('s') }
    cells.set(point.ref, item)
    if (!rows.has(point.row)) rows.set(point.row, [])
    rows.get(point.row).push(item)
  }
  return { name, xml, cells, rows, merges }
}

function readOptions(formula, sheet, sheets, names) {
  const expression = formula.trim().replace(/^=/, '')
  if (/^"[^"]*"$/.test(expression)) {
    return { source: 'inline', options: expression.slice(1, -1).split(',').map((item) => item.trim()).filter(Boolean) }
  }
  const named = names.find((item) => item.name.toLowerCase() === expression.toLowerCase() && item.sheet === sheet.name) ??
    names.find((item) => item.name.toLowerCase() === expression.toLowerCase() && item.sheet === undefined)
  const reference = named?.formula ?? expression
  const match = reference.match(/^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?([^!]+)$/)
  if (!match) return undefined
  const target = sheets.get(match[1]?.replaceAll("''", "'") ?? match[2] ?? sheet.name)
  const area = range(match[3])
  if (!target || !area) return undefined
  const { start, end } = area
  if ((end.row - start.row + 1) * (end.column - start.column + 1) > 1000) return undefined
  const options = []
  for (let row = start.row; row <= end.row; row++) {
    for (let col = start.column; col <= end.column; col++) {
      const text = target.cells.get(columnName(col) + row)?.text
      if (text) options.push(text)
    }
  }
  return { source: named ? 'named range' : 'range', options: [...new Set(options)] }
}

export function analyzeWorkbook(parts) {
  const xml = parts.get('xl/workbook.xml')
  const rels = parts.get('xl/_rels/workbook.xml.rels')
  if (!rels) throw new Error('Workbook tidak memiliki daftar referensi worksheet.')
  const relations = new Map(elements(rels, 'Relationship').map((item) => [
    item.getAttribute('Id'), { target: item.getAttribute('Target'), type: item.getAttribute('Type') ?? '' },
  ]))
  const sharedRel = [...relations.values()].find((item) => item.type.endsWith('/sharedStrings'))
  const sharedXml = sharedRel && parts.get(resolvePart('xl/workbook.xml', sharedRel.target))
  const shared = sharedXml ? elements(sharedXml, 'si').map((item) => elements(item, 't').map((part) => part.textContent).join('')) : []
  const warnings = new Set()
  const sheetNodes = elements(xml, 'sheet')
  const sheetNames = sheetNodes.map((item) => item.getAttribute('name'))
  const sheets = new Map()
  for (const sheet of sheetNodes) {
    const name = sheet.getAttribute('name')
    const rel = relations.get(Array.from(sheet.attributes).find((item) => item.localName === 'id')?.value)
    if (!rel?.type.endsWith('/worksheet')) {
      warnings.add('Worksheet khusus atau referensi worksheet tidak dikenali: ' + name)
      continue
    }
    const content = parts.get(resolvePart('xl/workbook.xml', rel.target))
    if (!content || content.documentElement.localName !== 'worksheet') throw new Error('XML worksheet tidak ditemukan: ' + name)
    sheets.set(name, getSheet(name, content, shared))
  }
  if (!sheets.size) throw new Error('Tidak ada worksheet yang bisa dianalisis.')

  const names = elements(xml, 'definedName').map((item) => ({
    name: item.getAttribute('name'), formula: item.textContent,
    sheet: item.hasAttribute('localSheetId') ? sheetNames[Number(item.getAttribute('localSheetId'))] : undefined,
  }))
  const candidates = new Map()
  const groups = []
  const summaries = []
  for (const sheet of sheets.values()) {
    const { name, cells, rows, merges } = sheet
    function add(point, label, kind, extra = {}) {
      if (!point) return
      const target = merges.find((item) => contains(item, point))?.start ?? point
      if (cells.get(target.ref)?.formula !== undefined) return
      const id = name + '!' + target.ref
      if (!candidates.has(id)) candidates.set(id, {
        id, label, kind, target: { sheet: name, cell: target.ref }, location: id, ...extra,
      })
    }

    const validations = []
    for (const item of elements(sheet.xml, 'dataValidation')) {
      if (item.getAttribute('type') !== 'list') continue
      const locations = (item.getAttribute('sqref') || elements(item, 'sqref')[0]?.textContent || '').trim()
      const formula = elements(item, 'formula1')[0]?.textContent ?? ''
      const result = readOptions(formula, sheet, sheets, names)
      if (!result) warnings.add('Sumber dropdown belum bisa dibaca di ' + name + '!' + locations + '.')
      validations.push({ locations, formula, source: result?.source, options: result?.options ?? [] })
      for (const location of locations.split(/\s+/)) {
        add(range(location)?.start, 'Dropdown ' + location, 'select', result)
      }
    }

    const formulas = []
    const totals = []
    const checkboxes = []
    for (const cell of cells.values()) {
      if (cell.formula !== undefined) {
        formulas.push(cell.ref)
        if (/\b(?:SUM|SUBTOTAL|SUMIF|SUMIFS)\s*\(/i.test(cell.formula)) totals.push(cell.ref)
        continue
      }
      const placeholders = [...cell.text.matchAll(placeholderPattern)].map((item) => item[1])
      if (placeholders.length) {
        add(cell, placeholders.join(', '), 'placeholder', { placeholders })
        continue
      }
      if (checkboxPattern.test(cell.text)) {
        add(cell, cell.text.replace(checkboxPattern, '').trim() || 'Kotak centang ' + cell.ref, 'checkbox')
        checkboxes.push(cell)
        continue
      }
      const label = cell.text.replace(/:\s*$/, '').trim()
      if (!/^(?:nama|departemen|divisi|tanggal|tgl|tujuan|keperluan|alamat|nomor|no\.|keterangan|catatan|name|date)\b/i.test(label)) continue
      const labelMerge = merges.find((item) => item.start.ref === cell.ref)
      const column = (labelMerge?.end.column ?? cell.column) + 1
      const target = address(columnName(column) + cell.row)
      if (target && !cells.get(target.ref)?.text) add(target, label, /^(tanggal|tgl|date)\b/i.test(label) ? 'date' : 'text')
    }

    for (const [row, rowCells] of rows) {
      const headers = rowCells.filter((cell) => /[\p{L}]/u.test(cell.text) && cell.text.length <= 60 && cell.formula === undefined && !checkboxPattern.test(cell.text))
        .sort((a, b) => a.column - b.column)
      if (headers.length < 2 || !headers.every((cell, index) => !index || cell.column === headers[index - 1].column + 1)) continue
      const example = headers.map((cell) => cells.get(columnName(cell.column) + (row + 1)))
      const blanks = example.filter((cell) => cell?.styled && !cell.text && cell.formula === undefined)
      if (blanks.length < 2) continue
      groups.push({ name: 'Tabel baris ' + row, location: name + '!' + headers[0].ref, prototypeRow: row + 1, columns: headers.map((cell) => cell.text) })
    }

    const optionRows = Map.groupBy(checkboxes, (cell) => cell.row)
    for (const [row, items] of optionRows) {
      if (items.length > 1) groups.push({ name: 'Grup opsi baris ' + row, location: name + '!' + items[0].ref, columns: items.map((item) => item.text) })
    }
    if (elements(sheet.xml, 'oleObject').length || elements(sheet.xml, 'controls').length) {
      warnings.add('Kontrol Excel aktif belum didukung di ' + name + '. Gunakan kotak centang berbasis teks.')
    }
    summaries.push({
      name, merges: merges.map(({ start, end }) => start.ref + ':' + end.ref),
      validations, formulas, totals, conditionalFormatting: elements(sheet.xml, 'conditionalFormatting').length,
      drawings: elements(sheet.xml, 'drawing').length,
      printArea: names.find((item) => item.sheet === name && item.name === '_xlnm.Print_Area')?.formula,
    })
  }
  if (!candidates.size) warnings.add('Sel input belum terdeteksi. Periksa struktur template sebelum digunakan.')
  return { candidates: [...candidates.values()], groups, warnings: [...warnings], sheets: summaries }
}
