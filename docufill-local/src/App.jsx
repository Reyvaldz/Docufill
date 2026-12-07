import { useEffect, useState } from 'react'
import BrandLogo from './components/BrandLogo.jsx'
import TemplateReview from './components/TemplateReview.jsx'
import { analyzeTemplate } from './document/analyze.js'
import { defaultCategories, getTemplateSource, readDashboard, saveTemplate, storageMessage } from './storage/index.js'

const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
const noData = { templates: [], documents: 0 }
const sections = { dashboard: 'Dashboard', library: 'Pustaka Template' }

export default function App() {
  const [section, setSection] = useState('dashboard')
  const [data, setData] = useState(noData)
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState('')
  const [draft, setDraft] = useState(null)
  const [selected, setSelected] = useState(null)
  const categories = [...new Set([...defaultCategories, ...data.templates.map((template) => template.categoryId)])]

  useEffect(() => {
    let mounted = true
    function blocked() {
      setError('Tutup tab DocuFill lain agar penyimpanan dapat diperbarui.')
    }
    function reload() {
      setUnavailable(true)
      setError('Versi penyimpanan diperbarui di tab lain. Muat ulang halaman untuk melanjutkan.')
    }
    window.addEventListener('docufill-storage-blocked', blocked)
    window.addEventListener('docufill-storage-reload', reload)
    readDashboard().then((result) => {
      if (mounted) { setData(result); setError('') }
    }).catch((failure) => {
      if (mounted) { setUnavailable(true); setError(storageMessage(failure)) }
    }).finally(() => { if (mounted) setLoading(false) })
    return () => {
      mounted = false
      window.removeEventListener('docufill-storage-blocked', blocked)
      window.removeEventListener('docufill-storage-reload', reload)
    }
  }, [])

  function navigate(next) {
    setSection(next)
    setDraft(null)
    setSelected(null)
    if (!unavailable) setError('')
  }

  function beginUpload(template) {
    navigate('library')
    setNotice('')
    setDraft({ id: template?.id, format: template?.format, name: template?.name ?? '', category: template?.categoryId ?? 'Finance', confirmed: [] })
  }

  async function inspect(event) {
    const form = new FormData(event.currentTarget)
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const source = form.get('template')
      const name = form.get('name').trim()
      const category = form.get('category')
      if (!source?.name) throw new Error('Pilih file template.')
      if (!name) throw new Error('Masukkan nama template.')
      const analysis = await analyzeTemplate(source)
      if (draft.format && draft.format !== analysis.format) throw new Error('Gunakan format yang sama untuk versi baru.')
      setDraft({ ...draft, name, category, source, analysis })
    } catch (failure) {
      setError(storageMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  async function save(reviewed) {
    setBusy(true)
    setError('')
    try {
      await saveTemplate({ ...draft, confirmedIds: reviewed ? draft.confirmed : undefined })
    } catch (failure) {
      setError(storageMessage(failure))
      setBusy(false)
      return
    }
    setDraft(null)
    setFilter('')
    setNotice('Template tersimpan di browser ini.')
    try {
      setData(await readDashboard())
    } catch (failure) {
      setError('Template tersimpan. Muat ulang halaman untuk memperbarui pustaka. ' + storageMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  async function download(versionId) {
    setError('')
    try {
      const { source, filename } = await getTemplateSource(versionId)
      const url = URL.createObjectURL(source)
      const link = Object.assign(document.createElement('a'), { href: url, download: filename })
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (failure) {
      setError(storageMessage(failure))
    }
  }

  const templates = data.templates.filter((item) => !filter || item.categoryId === filter)
  const currentVersion = selected && data.templates.find((item) => item.id === selected.templateId)?.versions.find((item) => item.id === selected.versionId)
  const canUpload = !loading && !unavailable && !busy
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="border-b border-slate-800 bg-slate-950 px-5 py-4 text-white lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:p-6">
        <div className="flex items-center gap-3">
          <BrandLogo />
          <div><p className="text-lg font-bold tracking-tight">DocuFill</p><p className="text-xs text-slate-300">Local-First</p></div>
        </div>
        <nav aria-label="Menu utama" className="mt-5 flex flex-wrap gap-2 lg:mt-10 lg:flex-col">
          {Object.entries(sections).map(([key, label]) => (
            <button key={key} type="button" disabled={busy} aria-current={section === key ? 'page' : undefined} onClick={() => navigate(key)}
              className={'rounded-lg px-3 py-2.5 text-left text-sm font-medium ' + (section === key ? 'bg-teal-800 text-white' : 'text-slate-300 hover:bg-slate-800')}>
              {label}
            </button>
          ))}
        </nav>
      </aside>
      <main className="mx-auto w-full max-w-6xl px-4 py-7 sm:px-8 sm:py-10 lg:px-12">
        <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{sections[section]}</h1>
          {!draft && !selected && <button className="button primary" type="button" disabled={!canUpload} onClick={() => beginUpload()}>Tambah template</button>}
        </header>
        {notice && <p role="status" className="mb-4 rounded-xl bg-teal-50 p-4 text-sm text-teal-900">{notice}</p>}
        {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-900">{error}</p>}
        {loading && <p role="status" className="card">Membuka penyimpanan browser…</p>}
        {!loading && section === 'dashboard' && (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              {[['Template', data.templates.length], ['Versi tersimpan', data.templates.reduce((sum, item) => sum + item.versions.length, 0)], ['Dokumen', data.documents]].map(([label, count]) => (
                <article key={label} className="card"><h2 className="text-sm font-medium text-slate-600">{label}</h2><p className="mt-2 text-3xl font-bold">{unavailable ? '—' : count}</p></article>
              ))}
            </div>
            <section className="card">
              <h2 className="text-lg font-semibold">Penyimpanan lokal</h2>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">Template disimpan di alamat situs, browser, profil, dan perangkat yang sedang Anda gunakan. Data tidak berpindah otomatis ke alamat situs atau perangkat lain. Menghapus data situs juga menghapus template yang tersimpan.</p>
            </section>
            {!unavailable && !data.templates.length && <section className="card"><h2 className="text-lg font-semibold">Belum ada template</h2><p className="mt-2 text-sm text-slate-600">Unggah file Word atau Excel untuk melihat kandidat field yang dapat dipakai di formulir.</p></section>}
          </div>
        )}
        {!loading && section === 'library' && draft && (
          <section className="card">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">{draft.analysis ? 'Review template' : draft.id ? 'Tambah versi template' : 'Unggah template'}</h2>
              <button className="button" type="button" disabled={busy} onClick={() => navigate('library')}>Batal</button>
            </div>
            {!draft.analysis ? (
              <form onSubmit={inspect} className="max-w-xl space-y-4">
                <label className="block text-sm font-medium">Nama template<input className="input" name="name" defaultValue={draft.name} required maxLength={100} disabled={busy} /></label>
                <div><label className="block text-sm font-medium" htmlFor="template-category">Divisi</label><select className="input" id="template-category" name="category" defaultValue={draft.category} disabled={busy}>{categories.map((item) => <option key={item}>{item}</option>)}</select></div>
                <label className="block text-sm font-medium">File template<input name="template" className="input" type="file" accept={draft.format ? '.' + draft.format : '.docx,.xlsx'} required disabled={busy} /></label>
                <p className="text-sm text-slate-600">DOCX atau XLSX, maksimal 10 MiB. File dibaca di browser.</p>
                <button className="button primary" disabled={busy || unavailable}>{busy ? 'Menganalisis…' : 'Analisis template'}</button>
              </form>
            ) : (
              <>
                <p className="mb-5 break-words text-sm text-slate-600">{draft.name} · {draft.category} · {draft.source.name}</p>
                <fieldset disabled={busy || unavailable}>
                  <TemplateReview analysis={draft.analysis} confirmed={draft.confirmed} onToggle={(id) => setDraft((previous) => ({
                    ...previous, confirmed: previous.confirmed.includes(id) ? previous.confirmed.filter((item) => item !== id) : [...previous.confirmed, id],
                  }))} />
                </fieldset>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button className="button primary" type="button" disabled={busy || unavailable || !draft.confirmed.length} onClick={() => save(true)}>{busy ? 'Menyimpan…' : 'Simpan dengan field terpilih'}</button>
                  <button className="button" type="button" disabled={busy || unavailable} onClick={() => save(false)}>Simpan tanpa konfirmasi</button>
                </div>
              </>
            )}
          </section>
        )}
        {!loading && section === 'library' && !draft && currentVersion && (
          <section className="card">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-xl font-semibold">Review versi {currentVersion.number}</h2><p className="break-words text-sm text-slate-600">{currentVersion.filename}</p></div>
              <button className="button" type="button" onClick={() => setSelected(null)}>Kembali ke pustaka</button>
            </div>
            <TemplateReview analysis={currentVersion.analysis} confirmed={currentVersion.confirmedIds} />
          </section>
        )}
        {!loading && !unavailable && section === 'library' && !draft && !currentVersion && (
          <section aria-label="Daftar template" className="space-y-4">
            {data.templates.length > 0 && <label className="block max-w-xs text-sm font-medium">Filter divisi<select className="input" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">Semua divisi</option>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>}
            {!templates.length && <div className="card"><h2 className="font-semibold">{filter ? 'Belum ada template di divisi ini' : 'Pustaka masih kosong'}</h2><p className="mt-2 text-sm text-slate-600">Tambahkan template Word atau Excel untuk memulai.</p></div>}
            {templates.map((item) => (
              <article key={item.id} className="card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0"><h2 className="break-words text-xl font-semibold">{item.name}</h2><p className="mt-1 text-sm text-slate-600">{item.categoryId} · {item.format.toUpperCase()} · {item.versions.length} versi</p></div>
                  <button className="button" type="button" disabled={!canUpload} onClick={() => beginUpload(item)}>Tambah versi</button>
                </div>
                <ul className="mt-4 divide-y border-t border-slate-200">
                  {item.versions.map((version) => (
                    <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium">Versi {version.number} · {version.filename}</p>
                        <p className="text-xs text-slate-600">{dateFormat.format(new Date(version.createdAt))} · {version.reviewed ? version.confirmedIds.length + ' field dikonfirmasi' : 'Belum dikonfirmasi'}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button className="button" type="button" onClick={() => setSelected({ templateId: item.id, versionId: version.id })}>Lihat review</button>
                        <button className="button" type="button" onClick={() => download(version.id)}>Unduh asli</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </section>
        )}
      </main>
    </div>
  )
}
