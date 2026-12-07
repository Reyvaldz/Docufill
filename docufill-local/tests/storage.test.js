import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { DATABASE_NAME, getTemplateSource, openStorage, readDashboard, saveTemplate, storageMessage } from '../src/storage/index.js'

describe('IndexedDB', () => {
  it('menambah indeks pada upgrade tanpa menghapus catatan lama', async () => {
    const name = 'migration-' + crypto.randomUUID()
    const old = await openStorage(name, 1)
    await old.put('templates', { id: 'old', categoryId: 'IT' })
    old.close()
    const db = await openStorage(name)
    expect(db.version).toBe(2)
    expect(await db.getAllFromIndex('templates', 'categoryId', 'IT')).toEqual([{ id: 'old', categoryId: 'IT' }])
    db.close()
  })

  it('menyimpan sumber, membedakan deteksi dan konfirmasi, serta membuat versi baru secara konsisten', async () => {
    const source = new File(['dummy'], 'laporan.docx')
    const analysis = { format: 'docx', candidates: [{ id: 'name', label: 'Nama', kind: 'text', target: { placeholder: 'name' } }] }
    const input = { name: 'Laporan', source, analysis, category: 'IT' }
    await saveTemplate(input)
    const [template] = (await readDashboard()).templates
    expect(template.versions[0]).toMatchObject({ reviewed: false, confirmedIds: [], size: 5 })
    await Promise.all([
      saveTemplate({ ...input, id: template.id, confirmedIds: ['name', 'hilang'] }),
      saveTemplate({ ...input, id: template.id, confirmedIds: ['name'] }),
    ])
    const [updated] = (await readDashboard()).templates
    expect(updated.versions.map(({ number }) => number)).toEqual([3, 2, 1])
    expect(updated.activeVersionId).toBe(updated.versions[0].id)
    expect(updated.versions[0].confirmedIds).toEqual(['name'])
    const downloaded = await getTemplateSource(template.activeVersionId)
    expect(await downloaded.source.text()).toBe('dummy')
    const db = await openStorage(DATABASE_NAME)
    expect(await db.count('fields')).toBe(2)
    expect(await db.count('mappings')).toBe(2)
    db.close()
    await expect(saveTemplate({ ...input, id: 'unknown' })).rejects.toThrow('tidak tersedia')
    expect((await readDashboard()).templates).toHaveLength(1)
  })

  it('memberi pesan yang jelas ketika kuota habis', () => {
    expect(storageMessage(new DOMException('', 'QuotaExceededError'))).toContain('penuh')
  })
})
