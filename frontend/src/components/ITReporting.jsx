import { useEffect, useId, useRef, useState } from 'react'
import axios from 'axios'
import { Download, FileText, Plus, Trash2 } from 'lucide-react'
import { Modal } from './Modal.jsx'

const fieldClass = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm'
const primaryClass = 'inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50'
const secondaryClass = 'inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50'
const types = {
  text: 'Teks', textarea: 'Teks panjang', number: 'Angka', date: 'Tanggal', time: 'Waktu',
  select: 'Dropdown', radio: 'Radio', checkbox: 'Checkbox', multiselect: 'Multi-select', image: 'Foto',
}

function workspaceKey() {
  const stored = localStorage.getItem('docufill.itWorkspace')
  if (/^[a-f0-9]{64}$/.test(stored || '')) return stored
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  localStorage.setItem('docufill.itWorkspace', key)
  return key
}

async function saveDownload(response, filename) {
  const url = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function FieldMapping({ field, onChange }) {
  const update = (changes) => onChange({ ...field, ...changes })
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
      <legend className="max-w-full break-all px-2 text-xs font-medium text-slate-500">{field.key}</legend>
      <label className="text-sm text-slate-700">Label
        <input required maxLength={120} className={fieldClass} value={field.label}
          onChange={(event) => update({ label: event.target.value })} />
      </label>
      <label className="text-sm text-slate-700">Bagian formulir
        <input required maxLength={100} className={fieldClass} value={field.section}
          onChange={(event) => update({ section: event.target.value })} />
      </label>
      <label className="text-sm text-slate-700">Tipe input
        <select className={fieldClass} value={field.kind} onChange={(event) => update({ kind: event.target.value })}>
          {Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 self-end py-2 text-sm text-slate-700">
        <input type="checkbox" checked={field.required} onChange={(event) => update({ required: event.target.checked })} />
        Wajib diisi
      </label>
      {['select', 'radio', 'multiselect'].includes(field.kind) && (
        <label className="text-sm text-slate-700 sm:col-span-2">Pilihan, satu per baris
          <textarea required rows={3} className={fieldClass} value={field.options.join('\n')}
            onChange={(event) => update({ options: event.target.value.split('\n') })} />
        </label>
      )}
    </fieldset>
  )
}

function PhotoField({ value, onChange, label, required }) {
  const preview = useRef(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!value) return undefined
    const url = URL.createObjectURL(value)
    preview.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [value])
  const select = (file) => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
      setError('Pilih JPG, PNG, atau WebP maksimal 3 MiB.')
      return
    }
    setError('')
    onChange(file)
  }
  return (
    <div className="rounded-lg border border-dashed border-slate-300 p-3"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); select(event.dataTransfer.files[0]) }}>
      <label className="block text-sm font-medium text-slate-700">{label}
        <input key={value ? 'selected' : 'empty'} type="file" accept="image/jpeg,image/png,image/webp"
          required={required && !value} className={fieldClass}
          onChange={(event) => select(event.target.files[0])} />
      </label>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      {value && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <img ref={preview} alt={label} className="h-24 max-w-full rounded-lg object-contain" />
          <button type="button" className="text-sm font-medium text-red-700" onClick={() => onChange(null)}>Hapus foto</button>
        </div>
      )}
    </div>
  )
}

function ReportField({ field, value, onChange }) {
  const inputGroup = useId()
  const label = field.required ? field.label + ' (wajib)' : field.label
  if (field.kind === 'image') return <PhotoField label={label} required={field.required} value={value} onChange={onChange} />
  if (['checkbox', 'radio'].includes(field.kind)) {
    return (
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-700">{label}</legend>
        {field.kind === 'checkbox' ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" required={field.required} checked={value === true}
              onChange={(event) => onChange(event.target.checked)} /> Ya
          </label>
        ) : field.options.map((option) => (
          <label className="flex items-center gap-2 text-sm" key={option}>
            <input type="radio" name={inputGroup} required={field.required} checked={value === option} onChange={() => onChange(option)} /> {option}
          </label>
        ))}
      </fieldset>
    )
  }
  return (
    <label className="block text-sm font-medium text-slate-700">{label}
      {field.kind === 'textarea' ? (
        <textarea className={fieldClass} required={field.required} rows={3} value={value || ''}
          onChange={(event) => onChange(event.target.value)} />
      ) : ['select', 'multiselect'].includes(field.kind) ? (
        <select className={fieldClass} required={field.required}
          multiple={field.kind === 'multiselect'} value={value || (field.kind === 'multiselect' ? [] : '')}
          onChange={(event) => onChange(field.kind === 'multiselect'
            ? Array.from(event.target.selectedOptions, (option) => option.value)
            : event.target.value)}>
          {field.kind === 'select' && <option value="">Pilih</option>}
          {field.options.map((option) => <option key={option}>{option}</option>)}
        </select>
      ) : (
        <input type={field.kind} step={field.kind === 'number' ? 'any' : undefined} className={fieldClass}
          required={field.required} value={value || ''} onChange={(event) => onChange(event.target.value)} />
      )}
    </label>
  )
}

function FieldSections({ fields, renderField }) {
  const sections = new Map()
  for (const field of fields) {
    if (!sections.has(field.section)) sections.set(field.section, [])
    sections.get(field.section).push(field)
  }
  return Array.from(sections, ([name, items]) => (
    <section key={name} className="rounded-xl border border-slate-200 p-4">
      <h3 className="mb-4 text-sm font-semibold text-slate-900">{name}</h3>
      <div className="grid gap-4 sm:grid-cols-2">{items.map(renderField)}</div>
    </section>
  ))
}

export default function ITReporting({ apiUrl, picker = false, uploadRequested = false, onExit, onBack }) {
  const [templates, setTemplates] = useState([])
  const [dialog, setDialog] = useState('')
  const [master, setMaster] = useState(null)
  const [values, setValues] = useState({})
  const [groups, setGroups] = useState({})
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  function request(path, options) {
    return axios.request({
      ...options, url: apiUrl + '/it-reporting' + path,
      headers: { 'X-IT-Workspace': workspaceKey() },
    })
  }

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => axios.get(apiUrl + '/it-reporting/templates', { headers: { 'X-IT-Workspace': workspaceKey() } }))
      .then(({ data }) => { if (active) setTemplates(data) })
      .catch(() => { if (active) setError('Daftar template Word gagal dimuat.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [apiUrl])

  async function perform(action) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (exception) {
      let data = exception.response?.data
      if (data instanceof Blob) {
        const text = await data.text()
        try { data = JSON.parse(text) } catch { data = null }
      }
      setError(typeof data?.detail === 'string' ? data.detail : exception.response
        ? 'Data tidak dapat diproses. Periksa input dan batas unggahan.'
        : 'Ruang kerja IT tidak dapat dijangkau. Periksa koneksi dan penyimpanan browser.')
    } finally {
      setBusy(false)
    }
  }

  async function refresh() {
    const { data } = await request('/templates')
    setTemplates(data)
  }

  function openTemplate(id, mode) {
    perform(async () => {
      const { data } = await request('/templates/' + id)
      setMaster(data)
      setValues({})
      setGroups({})
      setDialog(mode)
    })
  }

  function upload(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    perform(async () => {
      const response = await request('/templates', { method: 'post', data })
      setMaster(response.data)
      setDialog('mapping')
      onExit()
      await refresh()
      setNotice('Template diunggah. Tinjau hasil analisis sebelum menggunakannya.')
    })
  }

  function saveMapping(event) {
    event.preventDefault()
    perform(async () => {
      await request('/templates/' + master.id + '/mapping', {
        method: 'put',
        data: {
          ...master,
          fields: master.fields.map(cleanOptions),
          groups: master.groups.map((group) => ({ ...group, fields: group.fields.map(cleanOptions) })),
        },
      })
      setDialog('')
      await refresh()
      setNotice('Pemetaan formulir disimpan.')
    })
  }

  function cleanOptions(field) {
    return { ...field, options: field.options.map((option) => option.trim()).filter(Boolean) }
  }

  function generate(event) {
    event.preventDefault()
    perform(async () => {
      const photos = []
      const encode = (data) => Object.fromEntries(Object.entries(data).map(([key, value]) => {
        if (!(value instanceof File)) return [key, value]
        photos.push(value)
        return [key, photos.length - 1]
      }))
      const payload = {
        fields: encode(values),
        groups: Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.map((row) => encode(row.values))])),
      }
      const form = new FormData()
      form.append('payload', JSON.stringify(payload))
      photos.forEach((photo) => form.append('photos', photo))
      const result = await request('/templates/' + master.id + '/generate', {
        method: 'post', data: form, responseType: 'blob',
      })
      await saveDownload(result, (values.report_title || master.name).replace(/[\\/:*?"<>|]/g, '-') + '.docx')
      setNotice('Laporan Word berhasil dibuat.')
    })
  }

  function updateRows(key, transform) {
    setGroups((current) => ({ ...current, [key]: transform(current[key] || []) }))
  }

  function close() {
    if (busy) return
    setDialog('')
    setError('')
    if (picker || uploadRequested) onExit()
  }

  const status = (
    <>
      {notice && <p role="status" className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{notice}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </>
  )

  const templateList = loading ? <p role="status" className="text-sm text-slate-600">Memuat template…</p>
    : templates.length === 0 ? (
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
        <FileText className="mx-auto mb-2" size={22} /> Belum ada template Word di ruang kerja browser ini.
      </div>
    ) : (
      <div className="grid gap-4 lg:grid-cols-2">
        {templates.map((item) => (
          <article key={item.id} className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-brand-700">{item.category}</p>
            <h4 className="mb-3 mt-1 break-words font-semibold text-slate-900">{item.name}</h4>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primaryClass} disabled={busy} onClick={() => openTemplate(item.id, 'report')}>Gunakan</button>
              {!picker && (
                <>
                  <button type="button" className={secondaryClass} disabled={busy} onClick={() => openTemplate(item.id, 'mapping')}>Review pemetaan</button>
                  <button type="button" className={secondaryClass} disabled={busy}
                    onClick={() => perform(async () => saveDownload(await request('/templates/' + item.id + '/download', { responseType: 'blob' }), 'template-it.docx'))}>
                    <Download size={15} /> Template
                  </button>
                  <button type="button" className={secondaryClass} disabled={busy} onClick={() => {
                    if (window.confirm('Hapus template "' + item.name + '"?')) perform(async () => {
                      await request('/templates/' + item.id, { method: 'delete' })
                      await refresh()
                      setNotice('Template dihapus.')
                    })
                  }}>
                    <Trash2 size={15} /> Hapus
                  </button>
                </>
              )}
            </div>
          </article>
        ))}
      </div>
    )

  return (
    <>
      {!picker && (
        <section className="card space-y-5">
          <div>
            <h3 className="text-xl font-semibold text-slate-900">Template Word · IT</h3>
            <p className="mt-1 text-sm text-slate-600">Pemetaan formulir untuk laporan Troubleshooting, Instalasi, dan Survei.</p>
          </div>
          {!dialog && !uploadRequested && status}
          {templateList}
        </section>
      )}
      {picker && !dialog && (
        <Modal title="Pilih template Word · IT" onClose={close} wide>
          <div className="space-y-4">
            <button type="button" className={secondaryClass} disabled={busy} onClick={onBack}>Kembali pilih jenis dokumen</button>
            {status}
            {templateList}
          </div>
        </Modal>
      )}
      {uploadRequested && !dialog && (
        <Modal title="Unggah template Word" onClose={close}>
          <form className="space-y-4" onSubmit={upload}>
            {status}
            <label className="block text-sm font-medium text-slate-700">Nama template<input name="name" required maxLength={120} className={fieldClass} /></label>
            <label className="block text-sm font-medium text-slate-700">Kategori
              <select name="category" className={fieldClass}>
                <option>Troubleshooting</option><option>Instalasi</option><option>Survei</option>
              </select>
            </label>
            <label className="block text-sm font-medium text-slate-700">File DOCX
              <input type="file" name="file" accept=".docx" required className={fieldClass} />
            </label>
            <button className={primaryClass} disabled={busy}>{busy ? 'Menganalisis…' : 'Unggah dan analisis'}</button>
          </form>
        </Modal>
      )}
      {dialog === 'mapping' && master && (
        <Modal title="Review pemetaan Word" onClose={close} wide>
          <form className="space-y-4" onSubmit={saveMapping}>
            {status}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium text-slate-700">Nama template
                <input className={fieldClass} value={master.name} required maxLength={120}
                  onChange={(event) => setMaster({ ...master, name: event.target.value })} />
              </label>
              <label className="text-sm font-medium text-slate-700">Kategori
                <input className={fieldClass} value={master.category} required maxLength={80}
                  onChange={(event) => setMaster({ ...master, category: event.target.value })} />
              </label>
            </div>
            {master.fields.map((field, index) => (
              <FieldMapping key={field.key} field={field} onChange={(next) =>
                setMaster({ ...master, fields: master.fields.map((current, position) => position === index ? next : current) })} />
            ))}
            {master.groups.map((group, groupIndex) => (
              <section key={group.key} className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                <label className="block text-sm font-semibold text-slate-700">Nama bagian berulang
                  <input className={fieldClass} value={group.label} required maxLength={120}
                    onChange={(event) => setMaster({ ...master, groups: master.groups.map((item, index) =>
                      index === groupIndex ? { ...item, label: event.target.value } : item) })} />
                </label>
                {group.fields.map((field, fieldIndex) => (
                  <FieldMapping key={field.key} field={field} onChange={(next) =>
                    setMaster({ ...master, groups: master.groups.map((item, index) => index === groupIndex
                      ? { ...item, fields: item.fields.map((current, position) => position === fieldIndex ? next : current) }
                      : item) })} />
                ))}
              </section>
            ))}
            <button className={primaryClass} disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan pemetaan'}</button>
          </form>
        </Modal>
      )}
      {dialog === 'report' && master && (
        <Modal title={'Isi laporan · ' + master.name} onClose={close} wide>
          <form className="space-y-4" onSubmit={generate}>
            {status}
            <FieldSections fields={master.fields} renderField={(field) => (
              <ReportField key={field.key} field={field} value={values[field.key]}
                onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
            )} />
            {master.groups.map((group) => (
              <section key={group.key} className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                <h3 className="font-semibold text-slate-900">{group.label}</h3>
                {(groups[group.key] || []).map((row, index) => (
                  <div className="space-y-3 rounded-xl bg-white p-3" key={row.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-slate-800">{group.label} {index + 1}</p>
                      <button type="button" className={secondaryClass}
                        onClick={() => updateRows(group.key, (rows) => rows.filter((item) => item.id !== row.id))}>Hapus entri</button>
                    </div>
                    <FieldSections fields={group.fields} renderField={(field) => (
                      <ReportField key={field.key} field={field} value={row.values[field.key]}
                        onChange={(value) => updateRows(group.key, (rows) => rows.map((item) => item.id === row.id
                          ? { ...item, values: { ...item.values, [field.key]: value } } : item))} />
                    )} />
                  </div>
                ))}
                <button type="button" className={secondaryClass} disabled={(groups[group.key] || []).length >= 100}
                  onClick={() => {
                    const id = Array.from(crypto.getRandomValues(new Uint32Array(2))).join('-')
                    updateRows(group.key, (rows) => [...rows, { id, values: {} }])
                  }}>
                  <Plus size={15} /> Tambah entri
                </button>
              </section>
            ))}
            <button className={primaryClass} disabled={busy}><Download size={16} /> {busy ? 'Membuat laporan…' : 'Generate dan unduh Word'}</button>
          </form>
        </Modal>
      )}
    </>
  )
}
