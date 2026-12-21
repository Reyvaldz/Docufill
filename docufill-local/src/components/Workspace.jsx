import { ArrowDownToLine, ArrowLeft, ArrowRight, Check, ChevronDown, FileSpreadsheet, FileText, FolderOpen, Layers, Plus, Search, ShieldCheck, UploadCloud } from 'lucide-react'
import TemplateReview from './TemplateReview.jsx'

export function FileIcon({ format }) {
  const Icon = format === 'xlsx' ? FileSpreadsheet : FileText
  return <span className={format === 'xlsx' ? 'file-icon file-excel' : 'file-icon'}><Icon size={22} aria-hidden="true" /></span>
}

export function Dashboard({ data, unavailable, canUpload, onUpload, onLibrary, onReview }) {
  const metrics = [
    ['Template', data.templates.length, FolderOpen],
    ['Versi tersimpan', data.templates.reduce((sum, item) => sum + item.versions.length, 0), Layers],
    ['Dokumen', data.documents, FileText],
  ]
  return (
    <div className="space-y-6">
      <section className="welcome">
        <div className="relative z-10 max-w-lg">
          <h2 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl">Mulai dari template Anda</h2>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-teal-50 sm:text-base">Unggah file Word atau Excel. DocuFill membantu menemukan kolom isian yang bisa Anda periksa sebelum menyimpan.</p>
          <button type="button" className="button welcome-button mt-6" disabled={!canUpload} onClick={onUpload}><Plus size={18} aria-hidden="true" /> Tambah template</button>
        </div>
        <div aria-hidden="true" className="welcome-art"><span /><FileText strokeWidth={1.35} /><FileSpreadsheet strokeWidth={1.35} /></div>
      </section>
      <section aria-label="Ringkasan penyimpanan" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {metrics.map(([label, count, Icon]) => (
          <article key={label} className="card flex items-center gap-4">
            <span className="file-icon file-excel"><Icon size={21} aria-hidden="true" /></span>
            <div><p className="text-2xl font-bold tabular-nums">{unavailable ? '—' : count}</p><h2 className="text-sm font-medium text-slate-600">{label}</h2></div>
          </article>
        ))}
      </section>
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Template terbaru</h2>
          <button className="text-button" type="button" onClick={onLibrary}>Lihat pustaka <ArrowRight size={16} aria-hidden="true" /></button>
        </div>
        {unavailable ? (
          <p className="mt-4 text-sm text-slate-600">Pustaka belum dapat dibuka.</p>
        ) : data.templates.length ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {data.templates.slice(0, 4).map((item) => (
              <li key={item.id}>
                <button type="button" className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-slate-50" onClick={() => onReview(item.id, item.activeVersionId)}>
                  <FileIcon format={item.format} />
                  <span className="min-w-0 flex-1"><strong className="block break-words text-sm">{item.name}</strong><span className="text-sm text-slate-600">{item.categoryId} · Versi {item.versionNumber}</span></span>
                  <ArrowRight size={17} className="shrink-0 text-slate-500" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="Belum ada template" description="File yang Anda simpan akan muncul di sini." />}
      </section>
      <details className="card privacy">
        <summary><ShieldCheck size={19} aria-hidden="true" /> Penyimpanan di browser <ChevronDown size={16} className="ml-auto" aria-hidden="true" /></summary>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600">File tersimpan di alamat situs, browser, profil, dan perangkat ini. Gunakan alamat yang sama untuk membuka pustaka. Menghapus data situs juga menghapus file yang tersimpan.</p>
      </details>
    </div>
  )
}

function EmptyState({ title, description, children }) {
  return (
    <div className="empty-state">
      <span className="file-icon file-excel"><FolderOpen size={23} aria-hidden="true" /></span>
      <h3 className="mt-3 font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-slate-600">{description}</p>
      {children}
    </div>
  )
}

export function Library({ items, categories, filter, setFilter, query, setQuery, canUpload, onUpload, onReview, onDownload }) {
  const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
  const phrase = query.trim().toLocaleLowerCase('id-ID')
  const templates = items.filter((item) =>
    (!filter || item.categoryId === filter) &&
    [item.name, item.categoryId, ...item.versions.map((version) => version.filename)].some((value) => value.toLocaleLowerCase('id-ID').includes(phrase))
  )
  return (
    <section aria-label="Daftar template" className="space-y-4">
      {items.length > 0 && <div className="card grid gap-3 sm:grid-cols-[1fr_14rem]">
        <label className="block text-sm font-semibold">Cari template
          <span className="relative mt-1.5 block"><Search className="pointer-events-none absolute left-3 top-3.5 text-slate-500" size={17} aria-hidden="true" /><input type="search" className="input !mt-0 pl-9" placeholder="Cari nama template atau file" value={query} onChange={(event) => setQuery(event.target.value)} /></span>
        </label>
        <div><label htmlFor="filter-category" className="block text-sm font-semibold">Filter divisi</label><select id="filter-category" className="input" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">Semua divisi</option>{categories.map((item) => <option key={item}>{item}</option>)}</select></div>
      </div>}
      {!templates.length && (
        <div className="card">
          <EmptyState title={items.length ? 'Template tidak ditemukan' : 'Pustaka masih kosong'}
            description={items.length ? 'Coba kata kunci lain atau tampilkan semua divisi.' : 'Unggah file Word atau Excel untuk mulai membuat pustaka Anda.'}>
            {items.length
              ? <button type="button" className="button mt-4" onClick={() => { setQuery(''); setFilter('') }}>Reset pencarian dan filter</button>
              : <button type="button" className="button primary mt-4" disabled={!canUpload} onClick={() => onUpload()}><Plus size={17} aria-hidden="true" /> Tambah template</button>}
          </EmptyState>
        </div>
      )}
      {templates.map((item) => (
        <article key={item.id} className="card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <FileIcon format={item.format} />
              <div className="min-w-0"><h2 className="break-words text-lg font-bold">{item.name}</h2><p className="mt-0.5 text-sm text-slate-600">{item.categoryId} · {item.format.toUpperCase()} · {item.versions.length} versi</p></div>
            </div>
            <button className="button" type="button" disabled={!canUpload} onClick={() => onUpload(item)}><Plus size={17} aria-hidden="true" /> Tambah versi</button>
          </div>
          <ul className="mt-4 divide-y divide-slate-200 border-t border-slate-200">
            {item.versions.map((version) => (
              <li key={version.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 last:pb-0">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold">Versi {version.number} · {version.filename}</p>
                  <p className="mt-1 text-xs text-slate-600">{dateFormat.format(new Date(version.createdAt))} · <span className={version.reviewed ? 'text-teal-800' : 'text-amber-800'}>{version.reviewed ? version.confirmedIds.length + ' field dikonfirmasi' : 'Belum dikonfirmasi'}</span></p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="button" type="button" onClick={() => onReview(item.id, version.id)}>Lihat review</button>
                  <button className="button" type="button" onClick={() => onDownload(version.id)}><ArrowDownToLine size={16} aria-hidden="true" /> Unduh asli</button>
                </div>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  )
}

export function Upload({ draft, categories, disabled, busy, onUpdate, onInspect, onSave, onCancel, onBack }) {
  function chooseFile(file) {
    if (file) onUpdate({ source: file, name: draft.name || file.name.replace(/\.[^.]+$/, '').slice(0, 100) })
  }
  return (
    <section className="card">
      <ol aria-label="Langkah penyimpanan template" className="steps">
        <li aria-current={!draft.analysis ? 'step' : undefined}><span>{draft.analysis ? <Check size={15} aria-hidden="true" /> : '1'}</span> Pilih file</li>
        <li aria-current={draft.analysis ? 'step' : undefined}><span>2</span> Periksa dan simpan</li>
      </ol>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold sm:text-2xl">{draft.analysis ? 'Review template' : draft.id ? 'Tambah versi template' : 'Unggah template'}</h2>
          <p className="mt-1 text-sm text-slate-600">{draft.analysis ? 'Periksa kolom isian yang ditemukan.' : 'Pilih file, beri nama, lalu tentukan divisinya.'}</p>
        </div>
        <button className="text-button" type="button" disabled={busy} onClick={onCancel}>Batal</button>
      </div>
      {!draft.analysis ? (
        <form onSubmit={onInspect} className="space-y-5">
          <fieldset disabled={disabled} className="space-y-5">
            <label className="upload-picker" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
              event.preventDefault()
              if (!disabled) chooseFile(event.dataTransfer.files[0])
            }}>
              <UploadCloud size={27} aria-hidden="true" />
              <strong className="break-all">{draft.source?.name ?? 'Klik untuk memilih atau seret file ke sini'}</strong>
              <span className="text-sm text-slate-600">{draft.source ? 'Klik atau seret file lain untuk mengganti' : 'Word (.docx) atau Excel (.xlsx) · Maksimal 10 MiB'}</span>
              <input type="file" aria-label="File template" name="template" accept={draft.format ? '.' + draft.format : '.docx,.xlsx'} onChange={(event) => chooseFile(event.target.files[0])} />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold">Nama template<input className="input" name="name" value={draft.name} onChange={(event) => onUpdate({ name: event.target.value })} required maxLength={100} placeholder="Contoh: Form pengajuan" /></label>
              <div><label className="block text-sm font-semibold" htmlFor="template-category">Divisi</label><select className="input" id="template-category" name="category" value={draft.category} onChange={(event) => onUpdate({ category: event.target.value })}>{categories.map((item) => <option key={item}>{item}</option>)}</select></div>
            </div>
          </fieldset>
          <div className="workflow-actions">
            <p className="flex items-center gap-2 text-sm text-slate-600"><ShieldCheck size={17} className="shrink-0" aria-hidden="true" /> File diproses di browser ini.</p>
            <button className="button primary" disabled={disabled}>{busy ? 'Menganalisis…' : 'Analisis template'} <ArrowRight size={17} aria-hidden="true" /></button>
          </div>
        </form>
      ) : (
        <>
          <div className="mb-5 flex min-w-0 items-center gap-3 rounded-xl bg-slate-50 p-3">
            <FileIcon format={draft.analysis.format} /><div className="min-w-0"><p className="break-words font-semibold">{draft.name}</p><p className="break-words text-sm text-slate-600">{draft.category} · {draft.source.name}</p></div>
          </div>
          <fieldset disabled={disabled}>
            <TemplateReview analysis={draft.analysis} confirmed={draft.confirmed} onToggle={(id) => onUpdate({
              confirmed: draft.confirmed.includes(id) ? draft.confirmed.filter((item) => item !== id) : [...draft.confirmed, id],
            })} />
          </fieldset>
          <div className="workflow-actions">
            <button className="text-button" type="button" disabled={disabled} onClick={onBack}><ArrowLeft size={17} aria-hidden="true" /> Kembali ke file</button>
            <div className="flex flex-wrap gap-2">
              <button className="button" type="button" disabled={disabled} onClick={() => onSave(false)}>Simpan tanpa konfirmasi</button>
              <button className="button primary" type="button" disabled={disabled || !draft.confirmed.length} onClick={() => onSave(true)}>{busy ? 'Menyimpan…' : 'Simpan dengan field terpilih'}</button>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
