import { openDB } from 'idb'

export const DATABASE_NAME = 'docufill-local'
export const SCHEMA_VERSION = 2

export function openStorage(name = DATABASE_NAME, version = SCHEMA_VERSION) {
  let connection
  return openDB(name, version, {
    upgrade(db, oldVersion, newVersion, transaction) {
      if (oldVersion < 1) {
        for (const store of ['categories', 'templates', 'templateVersions', 'fields', 'mappings', 'documents', 'attachments', 'settings']) {
          db.createObjectStore(store, { keyPath: 'id' })
        }
      }
      if (oldVersion < 2 && newVersion >= 2) {
        transaction.objectStore('templates').createIndex('categoryId', 'categoryId')
        for (const store of ['templateVersions', 'fields', 'mappings']) {
          transaction.objectStore(store).createIndex('templateId', 'templateId')
        }
        transaction.objectStore('attachments').createIndex('documentId', 'documentId')
      }
    },
    blocked() {
      window.dispatchEvent(new Event('docufill-storage-blocked'))
    },
    blocking() {
      connection?.close()
      window.dispatchEvent(new Event('docufill-storage-reload'))
    },
  }).then((db) => {
    connection = db
    return db
  })
}

let database
function getDatabase() {
  database ??= openStorage().catch((error) => {
    database = undefined
    throw error
  })
  return database
}

export const defaultCategories = ['Finance', 'General Affairs', 'Human Resources', 'IT']

export async function readDashboard() {
  const db = await getDatabase()
  const tx = db.transaction(['templates', 'templateVersions', 'documents'], 'readonly')
  const [templates, versions, documents] = await Promise.all([
    tx.objectStore('templates').getAll(),
    tx.objectStore('templateVersions').getAll(),
    tx.objectStore('documents').count(),
    tx.done,
  ])
  const versionsByTemplate = Map.groupBy(versions, (version) => version.templateId)
  return {
    templates: templates.map((template) => ({
      ...template,
      versions: (versionsByTemplate.get(template.id) ?? []).sort((a, b) => b.number - a.number)
        .map(({ source, ...version }) => ({ ...version, size: source.size })),
    })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    documents,
  }
}

export async function saveTemplate({ id, name, category, source, analysis, confirmedIds }) {
  const db = await getDatabase()
  const tx = db.transaction(['categories', 'templates', 'templateVersions', 'fields', 'mappings'], 'readwrite')
  // Observe transaction failure even if a request fails before tx.done is awaited.
  const done = tx.done
  done.catch(() => {})
  try {
    const now = new Date().toISOString()
    const templates = tx.objectStore('templates')
    const existing = id ? await templates.get(id) : undefined
    if (id && !existing) throw new Error('Template yang dipilih sudah tidak tersedia.')
    const templateId = existing?.id ?? crypto.randomUUID()
    const versionId = crypto.randomUUID()
    const number = (existing?.versionNumber ?? 0) + 1
    const reviewed = Array.isArray(confirmedIds)
    const accepted = new Set(confirmedIds)
    const candidates = analysis.candidates.filter((field) => reviewed && accepted.has(field.id))
    await Promise.all([
      tx.objectStore('categories').put({ id: category, name: category }),
      templates.put({
        id: templateId, name, categoryId: category, format: analysis.format,
        activeVersionId: versionId, versionNumber: number, updatedAt: now,
      }),
      tx.objectStore('templateVersions').add({
        id: versionId, templateId, number, source, filename: source.name, createdAt: now, analysis,
        reviewed, confirmedIds: candidates.map(({ id }) => id),
      }),
      ...candidates.flatMap((field) => {
        const fieldId = versionId + ':' + field.id
        return [
          tx.objectStore('fields').add({ id: fieldId, templateId, versionId, label: field.label, kind: field.kind }),
          tx.objectStore('mappings').add({ id: fieldId, templateId, versionId, fieldId, target: field.target }),
        ]
      }),
    ])
    await done
  } catch (error) {
    try { tx.abort() } catch { /* The failed request may already have aborted it. */ }
    await done.catch(() => {})
    throw error
  }
}

export async function getTemplateSource(versionId) {
  const db = await getDatabase()
  const version = await db.get('templateVersions', versionId)
  if (!version) throw new Error('Versi template sudah tidak tersedia.')
  return version
}

export function storageMessage(error) {
  if (error.name === 'QuotaExceededError') return 'Ruang penyimpanan browser penuh. Data baru belum tersimpan.'
  if (['SecurityError', 'InvalidStateError', 'UnknownError', 'VersionError'].includes(error.name)) {
    return 'Penyimpanan browser tidak bisa dibuka. Coba gunakan profil browser biasa dan muat ulang halaman.'
  }
  return error.message || 'Operasi penyimpanan gagal.'
}
