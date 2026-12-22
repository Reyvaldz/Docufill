import { useEffect, useId, useRef, useState } from 'react'
import { Download, Plus } from 'lucide-react'
import { Modal } from './Modal.jsx'
import { useRevealAdded } from './useRevealAdded.js'
import { requestWord, saveDownload } from '../utils/wordTemplates.js'

const fieldClass = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm'
const primaryClass = 'inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50'
const secondaryClass = 'inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50'
const skippedField = Symbol('skippedField')
const types = {
  text: 'Teks', textarea: 'Teks panjang', number: 'Angka', date: 'Tanggal', time: 'Waktu',
  select: 'Dropdown', radio: 'Radio', checkbox: 'Checkbox', multiselect: 'Multi-select', image: 'Foto',
}

function FieldMapping({ field, onChange }) {
  const update = (changes) => onChange({ ...field, ...changes })
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
      <legend className="max-w-full break-all px-2 text-xs font-medium text-slate-500">{field.key}</legend>
      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
        {field.hidden && <span className="text-sm text-slate-500">Dihapus dari formulir</span>}
        <button type="button" className={secondaryClass + ' ml-auto'}
          onClick={() => update({ hidden: !field.hidden })}>
          {field.hidden ? 'Pulihkan field' : 'Hapus field'}
        </button>
      </div>
      {!field.hidden && <>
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
      </>}
    </fieldset>
  )
}

function PhotoField({ value, onChange, label, required }) {
  const preview = useRef(null)
  const [error, setError] = useState('')
  const file = value?.file
  useEffect(() => {
    if (!file) return undefined
    const url = URL.createObjectURL(file)
    preview.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  const select = (file) => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
      setError('Pilih JPG, PNG, atau WebP maksimal 3 MiB.')
      return
    }
    setError('')
    const dot = file.name.lastIndexOf('.')
    const extension = dot > 0 ? file.name.slice(dot) : ''
    onChange({ file, extension, name: extension ? file.name.slice(0, dot) : file.name })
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
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <img ref={preview} alt={label} className="h-24 max-w-full rounded-lg object-contain" />
            <button type="button" className="text-sm font-medium text-red-700" onClick={() => onChange(null)}>Hapus foto</button>
          </div>
          <label className="block text-sm font-medium text-slate-700">Nama foto
            <span className="flex items-center gap-2">
              <input type="text" className={fieldClass} value={value.name} maxLength={120}
                onChange={(event) => onChange({ ...value, name: event.target.value })} />
              {value.extension && <span className="shrink-0 text-slate-500">{value.extension}</span>}
            </span>
          </label>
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

function SkippableReportField({ field, value, onChange }) {
  if (field.required) return <ReportField field={field} value={value} onChange={onChange} />

  const skipped = value === skippedField
  return (
    <div className="flex min-w-0 items-start justify-between gap-2">
      <div className="min-w-0 flex-1">
        {skipped ? (
          <p className="py-2 text-sm text-slate-500">
            {field.label} <span className="text-xs">(dilewati)</span>
          </p>
        ) : (
          <ReportField field={field} value={value} onChange={onChange} />
        )}
      </div>
      <button type="button" aria-label={(skipped ? 'Tampilkan lagi ' : 'Lewati ') + field.label}
        className="shrink-0 rounded-md px-2 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
        onClick={() => onChange(skipped ? undefined : skippedField)}>
        {skipped ? 'Tampilkan lagi' : 'Lewati'}
      </button>
    </div>
  )
}

export default function ITReporting({ apiUrl, initialMaster, mode, onClose, onSaved }) {
  const revealEntry = useRevealAdded()
  const [master, setMaster] = useState(initialMaster)
  const [values, setValues] = useState({})
  const [groups, setGroups] = useState({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  function request(path, options) {
    return requestWord(apiUrl, path, options)
  }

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

  function saveMapping(event) {
    event.preventDefault()
    perform(async () => {
      const { data } = await request('/templates/' + master.id + '/mapping', {
        method: 'put',
        data: {
          ...master,
          fields: master.fields.map(cleanOptions),
          groups: master.groups.map((group) => ({ ...group, fields: group.fields.map(cleanOptions) })),
        },
      })
      onSaved(data)
    })
  }

  function cleanOptions(field) {
    return { ...field, options: field.options.map((option) => option.trim()).filter(Boolean) }
  }

  function downloadTemplate() {
    perform(async () => {
      const result = await request('/templates/' + master.id + '/download', { responseType: 'blob' })
      saveDownload(result, (master.name.trim() || initialMaster.name).replace(/[\\/:*?"<>|]/g, '-') + '.docx')
    })
  }

  function updateGroup(key, changes) {
    setMaster((current) => ({
      ...current,
      groups: current.groups.map((group) => group.key === key ? { ...group, ...changes } : group),
    }))
  }

  function generate(event) {
    event.preventDefault()
    perform(async () => {
      const photos = []
      const encode = (data) => Object.fromEntries(Object.entries(data)
        .filter(([, value]) => value !== skippedField)
        .map(([key, value]) => {
          if (!(value?.file instanceof File)) return [key, value]
          photos.push(value)
          return [key, photos.length - 1]
        }))
      const payload = {
        fields: encode(values),
        groups: Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.map((row) => encode(row.values))])),
      }
      const form = new FormData()
      form.append('payload', JSON.stringify(payload))
      photos.forEach(({ file, name, extension }) => {
        const stem = name.replace(/[<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '')
        form.append('photos', file, stem ? stem + extension : file.name)
      })
      const result = await request('/templates/' + master.id + '/generate', {
        method: 'post', data: form, responseType: 'blob',
      })
      const title = typeof values.report_title === 'string' ? values.report_title.trim() : ''
      saveDownload(result, (title || master.name).replace(/[\\/:*?"<>|]/g, '-') + '.docx')
      setNotice('Laporan Word berhasil dibuat.')
    })
  }

  function updateRows(key, transform) {
    setGroups((current) => ({ ...current, [key]: transform(current[key] || []) }))
  }

  function close() {
    if (!busy) onClose()
  }

  const status = (
    <>
      {notice && <p role="status" className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{notice}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </>
  )

  return (
    <>
      {mode === 'mapping' && (
        <Modal title="Review pemetaan Word" onClose={close} wide fixedActions>
          <form className="workspace-fixed-form" onSubmit={saveMapping}>
            <div className="workspace-dialog-scroll space-y-4">
            {status}
            <button type="button" className={secondaryClass} disabled={busy} onClick={downloadTemplate}>
              <Download size={16} /> Unduh template Word
            </button>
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
            {master.groups.map((group) => (
              <section key={group.key} className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {group.hidden && <span className="text-sm text-slate-500">{group.label || group.key} dihapus dari formulir</span>}
                  <button type="button" className={secondaryClass + ' ml-auto'}
                    onClick={() => updateGroup(group.key, { hidden: !group.hidden })}>
                    {group.hidden ? 'Pulihkan bagian' : 'Hapus bagian berulang'}
                  </button>
                </div>
                {!group.hidden && <>
                  <label className="block text-sm font-semibold text-slate-700">Nama bagian berulang
                    <input className={fieldClass} value={group.label} required maxLength={120}
                      onChange={(event) => updateGroup(group.key, { label: event.target.value })} />
                  </label>
                  {group.fields.map((field) => (
                    <FieldMapping key={field.key} field={field} onChange={(next) =>
                      updateGroup(group.key, { fields: group.fields.map((current) => current.key === field.key ? next : current) })} />
                  ))}
                </>}
              </section>
            ))}
            </div>
            <div className="workspace-modal-actions">
              <button className={primaryClass} disabled={busy}>Simpan pemetaan</button>
            </div>
          </form>
        </Modal>
      )}
      {mode === 'report' && (
        <Modal title={'Isi laporan · ' + master.name} onClose={close} wide fixedActions>
          <form className="workspace-fixed-form" onSubmit={generate}>
            <div className="workspace-dialog-scroll space-y-4">
            {status}
            <FieldSections fields={master.fields.filter((field) => !field.hidden)} renderField={(field) => (
              <SkippableReportField key={field.key} field={field} value={values[field.key]}
                onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
            )} />
            {master.groups.filter((group) => !group.hidden).map((group) => (
              <section key={group.key} className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                <h3 className="font-semibold text-slate-900">{group.label}</h3>
                {(groups[group.key] || []).map((row, index) => (
                  <div className="space-y-3 rounded-xl bg-white p-3" key={row.id} role="group" aria-label={`${group.label} ${index + 1}`} data-added-key={row.id} tabIndex={-1}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-slate-800">{group.label} {index + 1}</p>
                      <button type="button" className={secondaryClass}
                        onClick={() => updateRows(group.key, (rows) => rows.filter((item) => item.id !== row.id))}>Hapus entri</button>
                    </div>
                    <FieldSections fields={group.fields.filter((field) => !field.hidden)} renderField={(field) => (
                      <SkippableReportField key={field.key} field={field} value={row.values[field.key]}
                        onChange={(value) => updateRows(group.key, (rows) => rows.map((item) => item.id === row.id
                          ? { ...item, values: { ...item.values, [field.key]: value } } : item))} />
                    )} />
                  </div>
                ))}
                <button type="button" className={secondaryClass} disabled={(groups[group.key] || []).length >= 100}
                  onClick={(event) => {
                    const id = Array.from(crypto.getRandomValues(new Uint32Array(2))).join('-')
                    revealEntry(event, id)
                    updateRows(group.key, (rows) => [...rows, { id, values: {} }])
                  }}>
                  <Plus size={15} /> Tambah entri
                </button>
              </section>
            ))}
            </div>
            <div className="workspace-modal-actions">
              <button className={primaryClass} disabled={busy}><Download size={16} aria-hidden="true" /> {busy ? 'Membuat laporan…' : 'Buat dan unduh Word'}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
