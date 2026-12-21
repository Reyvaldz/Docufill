import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, FolderOpen, LayoutDashboard, Plus, ShieldCheck } from 'lucide-react'
import { Dashboard, Library, Upload } from './components/Workspace.jsx'
import BrandLogo from './components/BrandLogo.jsx'
import TemplateReview from './components/TemplateReview.jsx'
import { analyzeTemplate } from './document/analyze.js'
import { defaultCategories, getTemplateSource, readDashboard, saveTemplate, storageMessage } from './storage/index.js'

const noData = { templates: [], documents: 0 }
const sections = { dashboard: ['Dashboard', LayoutDashboard], library: ['Pustaka Template', FolderOpen] }

export default function App() {
  const [section, setSection] = useState('dashboard')
  const [data, setData] = useState(noData)
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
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

  const heading = useRef(null)
  const focusNextView = useRef(false)
  const view = draft ? (draft.analysis ? 'review' : 'upload') : selected ? 'version' : section
  useEffect(() => {
    if (focusNextView.current) {
      focusNextView.current = false
      heading.current?.focus()
    }
  }, [view])

  function navigate(next) {
    focusNextView.current = true
    setSection(next)
    setDraft(null)
    setSelected(null)
    if (!unavailable) setError('')
    setNotice('')
  }

  function beginUpload(template) {
    navigate('library')
    setDraft({ id: template?.id, format: template?.format, name: template?.name ?? '', category: template?.categoryId ?? 'Finance', confirmed: [] })
  }

  async function inspect(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { source, category } = draft
      const name = draft.name.trim()
      if (!source?.name) throw new Error('Pilih file template.')
      if (!name) throw new Error('Masukkan nama template.')
      const analysis = await analyzeTemplate(source)
      if (draft.format && draft.format !== analysis.format) throw new Error('Gunakan format yang sama untuk versi baru.')
      focusNextView.current = true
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
    focusNextView.current = true
    setDraft(null)
    setFilter('')
    setQuery('')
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

  function showReview(templateId, versionId) {
    focusNextView.current = true
    setSection('library')
    setNotice('')
    setError('')
    setSelected({ templateId, versionId })
  }

  const currentVersion = selected && data.templates.find((item) => item.id === selected.templateId)?.versions.find((item) => item.id === selected.versionId)
  const canUpload = !loading && !unavailable && !busy
  const title = sections[section][0]
  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">Lewati ke konten</a>
      <aside className="sidebar">
        <div className="flex items-center gap-3">
          <BrandLogo size={40} />
          <div><p className="text-lg font-bold tracking-tight">DocuFill</p><p className="text-xs text-slate-300">Local-First</p></div>
        </div>
        <nav aria-label="Menu utama" className="sidebar-nav">
          {Object.entries(sections).map(([key, [label, Icon]]) => (
            <button key={key} type="button" disabled={busy} aria-current={section === key ? 'page' : undefined} onClick={() => navigate(key)}>
              <Icon size={19} aria-hidden="true" /> {label}
            </button>
          ))}
        </nav>
        <div className="sidebar-note"><ShieldCheck size={17} aria-hidden="true" /> Data tersimpan di browser</div>
      </aside>
      <main id="main-content" className="main-content">
        <header className="page-heading">
          <div>
            <h1 ref={heading} tabIndex={-1}>{title}</h1>
            {!draft && !selected && <p>{section === 'dashboard' ? 'Ruang kerja dokumen Anda.' : 'Temukan dan kelola template yang tersimpan.'}</p>}
          </div>
          {!draft && !selected && section === 'library' && data.templates.length > 0 && <button className="button primary" type="button" disabled={!canUpload} onClick={() => beginUpload()}><Plus size={17} aria-hidden="true" /> Tambah template</button>}
        </header>
        {notice && <p role="status" className="message success">{notice}</p>}
        {error && <p role="alert" className="message failure">{error}</p>}
        {loading && <p role="status" className="card">Membuka penyimpanan browser…</p>}
        {!loading && section === 'dashboard' && <Dashboard data={data} unavailable={unavailable} canUpload={canUpload}
          onUpload={() => beginUpload()} onLibrary={() => navigate('library')} onReview={showReview} />}
        {!loading && section === 'library' && draft && (
          <Upload draft={draft} categories={categories} disabled={busy || unavailable} busy={busy}
            onUpdate={(changes) => setDraft((previous) => ({ ...previous, ...(changes.source ? { confirmed: [] } : {}), ...changes }))}
            onInspect={inspect} onSave={save} onCancel={() => navigate('library')}
            onBack={() => { focusNextView.current = true; setError(''); setDraft((previous) => ({ ...previous, analysis: undefined })) }} />
        )}
        {!loading && section === 'library' && !draft && currentVersion && (
          <section className="card">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0"><h2 className="text-xl font-bold">Review versi {currentVersion.number}</h2><p className="mt-1 break-words text-sm text-slate-600">{currentVersion.filename}</p></div>
              <button className="text-button" type="button" onClick={() => navigate('library')}><ArrowLeft size={17} aria-hidden="true" /> Kembali ke pustaka</button>
            </div>
            <TemplateReview analysis={currentVersion.analysis} confirmed={currentVersion.confirmedIds} />
          </section>
        )}
        {!loading && !unavailable && section === 'library' && !draft && !currentVersion && (
          <Library items={data.templates} categories={categories} filter={filter} setFilter={setFilter} query={query} setQuery={setQuery}
            canUpload={canUpload} onUpload={beginUpload} onReview={showReview} onDownload={download} />
        )}
      </main>
    </div>
  )
}
