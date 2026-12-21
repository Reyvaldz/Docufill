import { describe, expect, it } from 'vitest'
import { analyzeTemplate } from '../src/document/analyze.js'
import { archiveLimits } from '../src/document/package.js'
import { createZip, wordSample, workbookSample } from '../scripts/create-samples.js'

async function file(parts, name, type) {
  return new File([await createZip(parts)], name, { type })
}

describe('analisis template', () => {
  it('menemukan tag Word lama, blok berulang, header dan footer', async () => {
    const result = await analyzeTemplate(await file(wordSample, 'dummy.docx'))
    expect(result.candidates.map(({ id }) => id)).toEqual(['nama', 'temuan.judul', 'barang.nama_barang', 'barang.jumlah', 'nomor', 'tanggal'])
    expect(result.groups.map(({ name }) => name)).toEqual(['temuan', 'barang'])
    expect(result.warnings).toEqual([])
  })

  it('memperingatkan ekspresi Word yang belum didukung', async () => {
    const parts = { ...wordSample, 'word/document.xml': wordSample['word/document.xml'].replace('{{ nama }}', '{{ nama | upper }}') }
    const result = await analyzeTemplate(await file(parts, 'dummy.docx'))
    expect(result.warnings).toContainEqual(expect.stringContaining('nama | upper'))
  })

  it('membaca dropdown inline, range, dan named range dan memilih anchor merged cells', async () => {
    const result = await analyzeTemplate(await file(workbookSample, 'dummy.xlsx'))
    expect(result.candidates).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'Form!B1', source: 'inline', options: ['Ya', 'Tidak'] }),
      expect.objectContaining({ id: 'Form!E2', source: 'range', options: ['Finance', 'IT'] }),
      expect.objectContaining({ id: 'Form!F5', source: 'named range', options: ['Finance', 'IT'] }),
    ]))
    expect(result.sheets[0].merges).toEqual(['B1:D1', 'B2:B3', 'E2:F3'])
    expect(result.sheets[0].totals).toEqual(['C8'])
    expect(result.sheets[0]).toMatchObject({ drawings: 1, conditionalFormatting: 1, printArea: 'Form!$A$1:$F$12' })
    expect(result.groups).toEqual(expect.arrayContaining([
      expect.objectContaining({ prototypeRow: 7, location: 'Form!A6' }),
      expect.objectContaining({ location: 'Form!A4', columns: ['☐ Survei', '☐ Instalasi'] }),
    ]))
  })
})

describe('validasi arsip', () => {
  it.each([
    ['format palsu', () => file(wordSample, 'dummy.xlsx'), 'Struktur file'],
    ['ekstensi lain', () => file(wordSample, 'dummy.zip'), 'ekstensi'],
    ['MIME salah', () => file(wordSample, 'dummy.docx', 'image/png'), 'Tipe file'],
    ['signature salah', () => new File(['asal'], 'dummy.docx'), 'arsip Office'],
    ['arsip terpotong', () => new File([new Uint8Array([80, 75, 3, 4, 0])], 'dummy.docx'), 'Arsip template rusak'],
    ['entri duplikat', () => file({ ...wordSample, 'WORD/DOCUMENT.XML': '<x/>' }, 'dummy.docx'), 'duplikat'],
    ['path traversal', () => file({ ...wordSample, 'word/../rahasia.xml': '<x/>' }, 'dummy.docx'), 'berbahaya'],
    ['objek tertanam', () => file({ ...wordSample, 'word/embeddings/object.bin': 'dummy' }, 'dummy.docx'), 'objek tertanam'],
    ['tautan eksternal', () => file({ ...wordSample, 'word/_rels/example.rels': '<Relationships><Relationship TargetMode="External" Target="https://example.invalid"/></Relationships>' }, 'dummy.docx'), 'eksternal'],
    ['deklarasi XML', () => file({ ...wordSample, 'word/bad.xml': '<!DOCTYPE x><x/>' }, 'dummy.docx'), 'XML template'],
  ])('menolak %s', async (_scenario, create, message) => {
    await expect(analyzeTemplate(await create())).rejects.toThrow(message)
  })

  it.each([
    ['upload', 3, 'batas upload'],
    ['entry', 20, 'salah satu bagian'],
    ['total', 1200, 'setelah ekstraksi'],
    ['count', 2, 'Jumlah bagian'],
  ])('menerapkan batas %s', async (key, value, message) => {
    await expect(analyzeTemplate(await file(wordSample, 'dummy.docx'), { ...archiveLimits, [key]: value })).rejects.toThrow(message)
  })
})
