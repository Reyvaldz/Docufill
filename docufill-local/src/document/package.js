import { BlobReader, ERR_UNSAFE_FILENAME, ZipReader } from '@zip.js/zip.js'
import { DOMParser } from '@xmldom/xmldom'

class InvalidPackageError extends Error {}

const MiB = 1024 * 1024
export const archiveLimits = { upload: 10 * MiB, total: 48 * MiB, entry: 16 * MiB, count: 1000 }
const formats = {
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', part: 'word/document.xml', main: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', part: 'xl/workbook.xml', main: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml' },
}

export function elements(node, name) {
  return Array.from(node.getElementsByTagName('*')).filter((element) => element.localName === name)
}

export function children(node, name) {
  return Array.from(node?.childNodes ?? []).filter((element) => element.nodeType === 1 && element.localName === name)
}

export function readXml(bytes, part) {
  let source
  try {
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8'
    source = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    if (/<!\s*(DOCTYPE|ENTITY)/i.test(source)) throw new InvalidPackageError()
    return new DOMParser({ onError: (_level, message) => { throw new InvalidPackageError(message) } }).parseFromString(source, 'application/xml')
  } catch {
    throw new InvalidPackageError('XML template tidak valid atau mengandung deklarasi terlarang: ' + part)
  }
}

export function resolvePart(base, target) {
  if (!target || /[\\:%?#\u0000-\u0020]/.test(target) || target.startsWith('//')) {
    throw new InvalidPackageError('Paket memuat referensi file yang tidak didukung.')
  }
  const segments = target.startsWith('/') ? [] : base.split('/').slice(0, -1)
  for (const item of target.replace(/^\//, '').split('/')) {
    if (item === '..') {
      if (!segments.length) throw new InvalidPackageError('Referensi file keluar dari paket.')
      segments.pop()
    } else if (item && item !== '.') {
      segments.push(item)
    }
  }
  return segments.join('/')
}

export async function readOfficePackage(file, limits = archiveLimits) {
  const format = file.name.split('.').pop().toLowerCase()
  const expected = formats[format]
  if (!expected) throw new InvalidPackageError('Pilih file dengan ekstensi .docx atau .xlsx.')
  if (file.size > limits.upload) throw new InvalidPackageError('File melebihi batas upload ' + limits.upload / MiB + ' MiB.')
  if (file.type && ![expected.mime, 'application/octet-stream', 'application/zip', 'application/x-zip-compressed'].includes(file.type)) {
    throw new InvalidPackageError('Tipe file tidak sesuai dengan ekstensi.')
  }
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  if (signature.join(',') !== '80,75,3,4') throw new InvalidPackageError('File bukan arsip Office yang valid.')

  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  const parts = new Map()
  const seen = new Set()
  let declared = 0
  let total = 0
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const name = entry.filename
      const key = name.replace(/\/$/, '').toLowerCase()
      if (seen.size >= limits.count) throw new InvalidPackageError('Jumlah bagian arsip melewati batas.')
      if (!key || seen.has(key) || /[\\:\u0000-\u001f\u007f]/.test(name) || key.split('/').some((part) => !part || part === '.' || part === '..')) {
        throw new InvalidPackageError('Arsip memiliki nama bagian berbahaya atau duplikat.')
      }
      seen.add(key)
      if (entry.encrypted || /(^|\/)(activex|embeddings|customui|externallinks|querytables)(\/|$)|vbaproject|connections\.xml$/.test(key)) {
        throw new InvalidPackageError('Hapus makro, objek tertanam, koneksi data, atau bagian aktif dari template.')
      }
      if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0 || entry.uncompressedSize > limits.entry) {
        throw new InvalidPackageError('Ukuran salah satu bagian arsip melewati batas.')
      }
      declared += entry.uncompressedSize
      if (declared > limits.total) throw new InvalidPackageError('Ukuran arsip setelah ekstraksi melewati batas.')
      if (entry.directory) continue

      const isXml = /\.(xml|rels)$/i.test(name)
      const chunks = []
      let size = 0
      await entry.getData(new WritableStream({
        write(chunk) {
          size += chunk.byteLength
          total += chunk.byteLength
          if (size > entry.uncompressedSize || size > limits.entry || total > limits.total) {
            throw new InvalidPackageError('Ukuran hasil ekstraksi melewati batas.')
          }
          if (isXml) chunks.push(chunk)
        },
      }), { checkSignature: true, checkOverlappingEntry: true, useWebWorkers: false })
      if (size !== entry.uncompressedSize) throw new InvalidPackageError('Ukuran isi arsip tidak cocok.')
      if (isXml) {
        const bytes = new Uint8Array(size)
        let offset = 0
        for (const chunk of chunks) {
          bytes.set(chunk, offset)
          offset += chunk.byteLength
        }
        parts.set(name, readXml(bytes, name))
      }
    }
  } catch (error) {
    if (error instanceof InvalidPackageError) throw error
    if (error.message === ERR_UNSAFE_FILENAME) throw new InvalidPackageError('Arsip memiliki nama bagian berbahaya.')
    throw new InvalidPackageError('Arsip template rusak atau tidak dapat dibaca.')
  } finally {
    await reader.close()
  }

  const content = parts.get('[Content_Types].xml')
  const root = parts.get('_rels/.rels')
  const main = parts.get(expected.part)?.documentElement
  const mainName = format === 'docx' ? 'document' : 'workbook'
  if (content?.documentElement.localName !== 'Types' || root?.documentElement.localName !== 'Relationships' || main?.localName !== mainName ||
      !elements(content, 'Override').some((item) => item.getAttribute('PartName') === '/' + expected.part && item.getAttribute('ContentType') === expected.main) ||
      !elements(root, 'Relationship').some((item) => item.getAttribute('Type')?.endsWith('/officeDocument') && item.getAttribute('Target')?.replace(/^\//, '') === expected.part)) {
    throw new InvalidPackageError('Struktur file tidak cocok dengan format ' + format.toUpperCase() + '.')
  }
  for (const entry of elements(content, 'Override').concat(elements(content, 'Default'))) {
    if (/macroenabled|vba|activex|oleobject/i.test(entry.getAttribute('ContentType'))) {
      throw new InvalidPackageError('Simpan template sebagai file Office tanpa makro atau objek aktif.')
    }
  }
  for (const [name, xml] of parts) {
    if (name.toLowerCase().endsWith('.rels') && elements(xml, 'Relationship').some((item) =>
      item.getAttribute('TargetMode')?.toLowerCase() === 'external' ||
      /^(?:[a-z][\w+.-]*:|\/\/|\\)/i.test(item.getAttribute('Target')?.trim() ?? ''))) {
      throw new InvalidPackageError('Template berisi tautan atau resource eksternal. Hapus tautan tersebut sebelum mengunggah.')
    }
  }
  return { format, parts }
}
