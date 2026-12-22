import { useEffect, useId, useMemo, useState } from 'react'
import axios from 'axios'
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  Download,
  FilePlus,
  FileText,
  Files,
  FolderKanban,
  Image,
  LayoutGrid,
  Mail,
  Moon,
  Pencil,
  Plus,
  Search,
  Send,
  Sun,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import BrandLogo from './components/BrandLogo.jsx'
import DocumentTable from './components/DocumentTable.jsx'
import { FormField, Modal, ModalActions } from './components/Modal.jsx'
import { useRevealAdded } from './components/useRevealAdded.js'
import ITReporting from './components/ITReporting.jsx'
import { requestWord, saveDownload } from './utils/wordTemplates.js'
import TemplateTabs from './components/TemplateTabs.jsx'
import {
  buildSubmissionName,
  formatDate,
  getSubmissionFieldType,
  getTodayDateInput,
} from './utils/documentHelpers.js'

const API_URL = import.meta.env.VITE_API_URL || '/api'
const MAX_FOLDER_PHOTOS = 30
const apiAssetUrl = (path) => `${API_URL.replace(/\/api\/?$/, '')}${path}`

function getSpreadsheetFieldOptions(field, analysis, values) {
  const validation = field.validation
  if (!validation?.dependent || !validation.parent_cell) return field.options || []
  const parentField = analysis.fields.find(
    (candidate) => candidate.input_cell === validation.parent_cell,
  )
  const parentValue = parentField ? values[parentField.key] : ''
  const matchedRange = Object.entries(validation.options_by_parent || {}).find(
    ([name]) => name.toLocaleLowerCase() === String(parentValue || '').toLocaleLowerCase(),
  )
  return matchedRange?.[1] || []
}

const defaultDashboard = {
  total_templates: 0,
  total_documents: 0,
  total_categories: 0,
  latest_documents: [],
  recent_activity: [],
}

const navigation = [
  { label: 'Dashboard', icon: LayoutGrid, target: 'dashboard' },
  { label: 'Pustaka Template', icon: FileText, target: 'templates' },
  { label: 'Dokumen Terbaru', icon: FolderKanban, target: 'documents' },
  { label: 'Semua Dokumen', icon: Files, target: 'all-documents' },
]

const pageTitles = {
  dashboard: 'Dashboard',
  templates: 'Pustaka Template',
  documents: 'Dokumen Terbaru',
  'all-documents': 'Semua Dokumen',
  'email-templates': 'Template Email',
}

const WALLPAPER_STORAGE_KEY = 'docufill.wallpaper'
const THEME_STORAGE_KEY = 'docufill.theme'
const wallpaperPresets = [
  { id: 'plain', label: 'Polos', background: '#f6f7fb' },
  {
    id: 'ocean',
    label: 'Biru laut',
    background: 'linear-gradient(135deg, #dbeafe 0%, #eff6ff 48%, #ccfbf1 100%)',
  },
  {
    id: 'lavender',
    label: 'Lavender',
    background: 'linear-gradient(135deg, #ede9fe 0%, #f5f3ff 52%, #dbeafe 100%)',
  },
  {
    id: 'sunset',
    label: 'Senja',
    background: 'linear-gradient(135deg, #ffedd5 0%, #fff7ed 50%, #fce7f3 100%)',
  },
  {
    id: 'forest',
    label: 'Hutan',
    background: 'linear-gradient(135deg, #dcfce7 0%, #f0fdf4 50%, #ccfbf1 100%)',
  },
]

function loadSavedTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light'
  } catch (error) {
    console.error('Unable to load saved theme', error)
    return 'light'
  }
}

function loadSavedWallpaper() {
  try {
    const saved = localStorage.getItem(WALLPAPER_STORAGE_KEY)
    if (!saved) return { type: 'preset', value: 'plain' }

    const wallpaper = JSON.parse(saved)
    const knownPreset = wallpaperPresets.some((preset) => preset.id === wallpaper.value)
    if (wallpaper.type === 'preset' && knownPreset) {
      return wallpaper
    }
    if (wallpaper.type === 'image' && wallpaper.value?.startsWith('data:image/jpeg;base64,')) {
      return wallpaper
    }
    return { type: 'preset', value: 'plain' }
  } catch (error) {
    console.error('Unable to load saved wallpaper', error)
    return { type: 'preset', value: 'plain' }
  }
}

function getWallpaperTextColor(image) {
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 32
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Browser tidak dapat memeriksa kontras wallpaper.')

  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
  let luminance = 0

  for (let index = 0; index < pixels.length; index += 4) {
    luminance += (pixels[index] * 299 + pixels[index + 1] * 587 + pixels[index + 2] * 114) / 1000
  }

  return luminance / (pixels.length / 4) < 145 ? '#f8fafc' : '#0f172a'
}

function FieldOptionsEditor({
  label,
  inputType,
  options,
  onChange,
  templates = [],
  currentTemplateId,
  currentTemplateOptions = {},
}) {
  const fieldOptions = options ?? []
  const revealOption = useRevealAdded()
  const optionListId = useId()
  const [sourceTemplateId, setSourceTemplateId] = useState('')
  const [sourceAnalysis, setSourceAnalysis] = useState(null)
  const [selectedSourceKey, setSelectedSourceKey] = useState('')
  const [sourceError, setSourceError] = useState('')
  const [loadingSource, setLoadingSource] = useState(false)
  const [bulkOptions, setBulkOptions] = useState(fieldOptions.join('\n'))
  useEffect(() => {
    setBulkOptions(fieldOptions.join('\n'))
  }, [options])
  const sourceFields = [
    ...(sourceAnalysis?.fields || []),
    ...(sourceAnalysis?.custom_fields || []),
    ...(sourceAnalysis?.headers || []),
  ].map((field) => ({
    key: field.key,
    label: field.label,
    options:
      String(sourceTemplateId) === String(currentTemplateId)
        ? currentTemplateOptions[field.key] ??
          sourceAnalysis?.field_options?.[field.key] ??
          field.options ??
          []
        : sourceAnalysis?.field_options?.[field.key] ?? field.options ?? [],
  }))
  const copyableSourceFields = sourceFields.filter((field) => field.options.length)

  const loadSourceTemplate = async (templateId) => {
    setSourceTemplateId(templateId)
    setSourceAnalysis(null)
    setSelectedSourceKey('')
    setSourceError('')
    if (!templateId) return

    setLoadingSource(true)
    try {
      const { data } = await axios.get(`${API_URL}/templates/${templateId}/analysis`)
      setSourceAnalysis(data)
    } catch (error) {
      console.error('Unable to load source template options', error)
      setSourceError(error.response?.data?.detail || 'Opsi template sumber tidak dapat dimuat.')
    } finally {
      setLoadingSource(false)
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
      <p className="text-xs font-medium text-slate-700">
        Opsi untuk {label || 'isian baru'}
      </p>
      {fieldOptions.map((option, index) => (
        <div key={index} data-added-key={`${optionListId}-option-${index}`} className="flex items-center gap-2">
          <input
            value={option}
            maxLength={200}
            aria-label={`Opsi ${index + 1} untuk ${label || 'isian baru'}`}
            onChange={(event) =>
              onChange(
                fieldOptions.map((currentOption, optionIndex) =>
                  optionIndex === index ? event.target.value : currentOption,
                ),
              )
            }
            placeholder={`Opsi ${index + 1}`}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            aria-label={`Hapus opsi ${index + 1} untuk ${label || 'isian baru'}`}
            onClick={() =>
              onChange(fieldOptions.filter((_, optionIndex) => optionIndex !== index))
            }
            className="rounded-lg p-2 text-red-700 hover:bg-red-50"
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <label className="block text-xs font-medium text-slate-700">
        Opsi massal (satu opsi per baris)
        <textarea
          rows={4}
          value={bulkOptions}
          onChange={(event) => setBulkOptions(event.target.value)}
          onBlur={() => {
            const uniqueOptions = []
            const seen = new Set()
            for (const rawOption of bulkOptions.split(/\r?\n/)) {
              const option = rawOption.trim()
              const normalized = option.toLocaleLowerCase()
              if (option && !seen.has(normalized)) {
                uniqueOptions.push(option)
                seen.add(normalized)
              }
            }
            onChange(uniqueOptions.slice(0, 100))
          }}
          aria-label={`Opsi massal untuk ${label || 'isian baru'}`}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </label>
      <button
        type="button"
        disabled={fieldOptions.length >= 100}
        onClick={(event) => {
          revealOption(event, `${optionListId}-option-${fieldOptions.length}`)
          onChange([...fieldOptions, ''])
        }}
        className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-3 py-2 text-xs font-medium text-brand-700 disabled:opacity-50"
      >
        <Plus size={14} />
        Tambah opsi
      </button>
      {templates.length > 0 && (
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <label className="block text-xs font-medium text-slate-700">
            Salin opsi dari template atau field lain
            <select
              value={sourceTemplateId}
              onChange={(event) => loadSourceTemplate(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Pilih template sumber</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                  {String(template.id) === String(currentTemplateId) ? ' (template ini)' : ''}
                </option>
              ))}
            </select>
          </label>
          {loadingSource && <p className="text-xs text-slate-500">Memuat opsi template…</p>}
          {sourceError && <p role="alert" className="text-xs text-red-700">{sourceError}</p>}
          {copyableSourceFields.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <select
                value={selectedSourceKey}
                onChange={(event) => setSelectedSourceKey(event.target.value)}
                aria-label="Pilih field sumber opsi"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Pilih field sumber</option>
                {copyableSourceFields.map((field) => (
                  <option key={field.key} value={field.key}>
                    {field.label} ({field.options.length} opsi)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedSourceKey}
                onClick={() => {
                  const source = copyableSourceFields.find(
                    (field) => field.key === selectedSourceKey,
                  )
                  if (source) onChange([...source.options])
                }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium disabled:opacity-50"
              >
                Gunakan opsi
              </button>
            </div>
          )}
          {sourceAnalysis && !copyableSourceFields.length && !loadingSource && (
            <p className="text-xs text-slate-500">Template ini belum memiliki field dropdown.</p>
          )}
        </div>
      )}
      <p className="text-xs text-slate-500">
        {fieldOptions.length
          ? inputType === 'checkbox'
            ? 'Pilihan ini muncul sebagai kotak centang.'
            : 'Pilihan ini muncul sebagai dropdown. Baris kosong tidak disimpan.'
          : inputType === 'checkbox'
            ? 'Tambahkan minimal satu opsi untuk kotak centang.'
            : 'Belum ada opsi; field tetap bisa diisi manual.'}
      </p>
    </div>
  )
}

function appendPhotoUploads(formData, photos) {
  photos.forEach(({ file, name, extension }) => {
    const stem = name.replace(/[<>:"/\\|?*]/g, '_').trim().replace(/[. ]+$/, '')
    formData.append('photos', file, stem ? stem + (extension || '.image') : file.name)
  })
}

function evidencePhotoKey(file) {
  return `${file.name}:${file.size}:${file.lastModified}`
}

function EvidencePhotoList({ photos, setPhotos }) {
  return (
    <ul className="space-y-2">
      {photos.map(({ file, name, extension }, index) => (
        <li key={evidencePhotoKey(file)} data-added-key={evidencePhotoKey(file)} className="flex items-end gap-2 text-xs text-slate-600">
          <label className="min-w-0 flex-1">
            Nama foto {index + 1}
            <span className="mt-1 flex items-center gap-1">
              <input
                type="text"
                value={name}
                maxLength={80}
                onChange={(event) => {
                  const nextName = event.target.value
                  setPhotos((current) => current.map((photo, photoIndex) =>
                    photoIndex === index ? { ...photo, name: nextName } : photo,
                  ))
                }}
                className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-slate-900"
              />
              {extension && <span className="shrink-0">{extension}</span>}
            </span>
          </label>
          <button
            type="button"
            onClick={() => setPhotos((current) => current.filter((_, photoIndex) => photoIndex !== index))}
            aria-label={`Hapus foto ${name || file.name}`}
            className="shrink-0 py-1.5 text-red-700"
          >
            Hapus
          </button>
        </li>
      ))}
    </ul>
  )
}

function App() {
  const revealAdded = useRevealAdded()
  const [dashboard, setDashboard] = useState(defaultDashboard)
  const [templates, setTemplates] = useState([])
  const [wordTemplates, setWordTemplates] = useState([])
  const [wordMaster, setWordMaster] = useState(null)
  const [documents, setDocuments] = useState([])
  const [categories, setCategories] = useState([])
  const [emailRecipients, setEmailRecipients] = useState([])
  const [emailTemplates, setEmailTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [activeSection, setActiveSection] = useState('dashboard')
  const [dialog, setDialog] = useState(null)
  const [notice, setNotice] = useState('')
  const [wallpaper, setWallpaper] = useState(loadSavedWallpaper)
  const [theme, setTheme] = useState(loadSavedTheme)
  const [wallpaperBusy, setWallpaperBusy] = useState(false)
  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const [templateQuery, setTemplateQuery] = useState('')
  const [selectedTemplateDivisionId, setSelectedTemplateDivisionId] = useState('all')
  const [returnToTemplatePicker, setReturnToTemplatePicker] = useState(false)
  const [saving, setSaving] = useState(false)
  const [templateUploadError, setTemplateUploadError] = useState('')
  const [deletingTemplateId, setDeletingTemplateId] = useState(null)
  const [deletingDocumentId, setDeletingDocumentId] = useState(null)
  const [openingDocumentId, setOpeningDocumentId] = useState(null)
  const [formTemplateId, setFormTemplateId] = useState('')
  const [documentMode, setDocumentMode] = useState('create')
  const [creationType, setCreationType] = useState('folder')
  const [emailAfterCreation, setEmailAfterCreation] = useState(false)
  const [editingDocumentId, setEditingDocumentId] = useState(null)
  const [documentName, setDocumentName] = useState('')
  const [purpose, setPurpose] = useState('')
  const [applicantName, setApplicantName] = useState('')
  const [applicationDate, setApplicationDate] = useState(getTodayDateInput)
  const [folderName, setFolderName] = useState('')
  const [evidencePhotos, setEvidencePhotos] = useState([])
  const [documentSaveError, setDocumentSaveError] = useState('')
  const [savedDocumentForm, setSavedDocumentForm] = useState('')
  const [editingFolderName, setEditingFolderName] = useState('')
  const [editingFolderPhotos, setEditingFolderPhotos] = useState([])
  const [templateAnalysis, setTemplateAnalysis] = useState(null)
  const [analysisError, setAnalysisError] = useState('')
  const [formFields, setFormFields] = useState({})
  const [customFields, setCustomFields] = useState([])
  const [itemRows, setItemRows] = useState([{}])
  const [editingTemplateId, setEditingTemplateId] = useState(null)
  const [templateFieldAnalysis, setTemplateFieldAnalysis] = useState(null)
  const [templateAnalysisError, setTemplateAnalysisError] = useState('')
  const [templateCustomFields, setTemplateCustomFields] = useState([])
  const [templateFieldOptions, setTemplateFieldOptions] = useState({})
  const [templateHiddenFields, setTemplateHiddenFields] = useState([])
  const [folderPreview, setFolderPreview] = useState(null)
  const [downloadedPreviewId, setDownloadedPreviewId] = useState(null)
  const [gmailDraftUrl, setGmailDraftUrl] = useState('')
  const [folderWorkflowStep, setFolderWorkflowStep] = useState('review')
  const [folderWorkflowError, setFolderWorkflowError] = useState('')
  const [selectedEmailRecipients, setSelectedEmailRecipients] = useState([])
  const [emailTemplateAppliedKey, setEmailTemplateAppliedKey] = useState('')
  const [emailSubject, setEmailSubject] = useState('')
  const [emailBody, setEmailBody] = useState('')
  const [newRecipientEmail, setNewRecipientEmail] = useState('')
  const [emailTemplateForm, setEmailTemplateForm] = useState({
    name: '',
    document_template_id: '',
    recipients: [],
    subject: '{document_name}',
    body: '',
  })
  const [editingEmailTemplateId, setEditingEmailTemplateId] = useState(null)

  useEffect(() => {
    if (wallpaper.type !== 'image' || wallpaper.textColor) return undefined

    let cancelled = false
    const image = new window.Image()
    image.onload = () => {
      try {
        const textColor = getWallpaperTextColor(image)
        if (!cancelled) {
          setWallpaper((current) =>
            current.value === wallpaper.value ? { ...current, textColor } : current,
          )
        }
      } catch (error) {
        console.error('Unable to determine wallpaper text contrast', error)
      }
    }
    image.onerror = () => console.error('Unable to load wallpaper for contrast detection')
    image.src = wallpaper.value

    return () => {
      cancelled = true
    }
  }, [wallpaper])

  const spreadsheetTemplates = templates.filter((template) =>
    template.file_name?.toLowerCase().endsWith('.xlsx'),
  )
  const categoryTemplates = spreadsheetTemplates.filter(
    (template) => String(template.category_id) === selectedCategoryId,
  )
  const catalogWordTemplates = wordTemplates.map((template) => ({
    ...template,
    category_id: (categories.find((category) =>
      category.name.toLowerCase() === template.category.toLowerCase(),
    ) || categories.find((category) => category.name.toUpperCase() === 'IT'))?.id,
    isWord: true,
  }))
  const catalogTemplates = [...templates, ...catalogWordTemplates]
  const pickerTemplates = creationType === 'folder' ? categoryTemplates : [
    ...categoryTemplates,
    ...catalogWordTemplates.filter((template) => String(template.category_id) === selectedCategoryId),
  ]
  const matchedEmailTemplate = emailTemplates.find(
    (template) =>
      String(template.document_template_id) === String(folderPreview?.template_id),
  )
  const templateDivisions = categories.map((category) => ({
    ...category,
    templates: catalogTemplates.filter(
      (template) => String(template.category_id) === String(category.id),
    ),
  }))
  const templateSearch = templateQuery.trim().toLocaleLowerCase('id-ID')
  const visibleTemplateDivisions = templateDivisions
    .filter((division) => selectedTemplateDivisionId === 'all' ||
      String(division.id) === selectedTemplateDivisionId)
    .map((division) => ({
      ...division,
      templates: division.templates.filter((template) =>
        [division.name, template.name, template.description].some((value) =>
          value?.toLocaleLowerCase('id-ID').includes(templateSearch))),
    }))
    .filter((division) => division.templates.length > 0)
  const selectedCategory = categories.find(
    (category) => String(category.id) === selectedCategoryId,
  )
  const submissionFields = {
    purpose:
      templateAnalysis?.fields.find(
        (field) =>
          !templateAnalysis.hidden_fields?.includes(field.key) &&
          getSubmissionFieldType(field.label) === 'purpose',
      ) ||
      customFields.find((field) => getSubmissionFieldType(field.label) === 'purpose'),
    applicantName:
      templateAnalysis?.fields.find(
        (field) =>
          !templateAnalysis.hidden_fields?.includes(field.key) &&
          getSubmissionFieldType(field.label) === 'applicantName',
      ) || customFields.find((field) => getSubmissionFieldType(field.label) === 'applicantName'),
    applicationDate:
      templateAnalysis?.fields.find(
        (field) =>
          !templateAnalysis.hidden_fields?.includes(field.key) &&
          getSubmissionFieldType(field.label) === 'applicationDate',
      ) || customFields.find((field) => getSubmissionFieldType(field.label) === 'applicationDate'),
  }
  const getCurrentSubmissionValue = (kind) => {
    const mappedField = submissionFields[kind]
    if (!mappedField) {
      return {
        purpose,
        applicantName,
        applicationDate,
      }[kind]
    }
    if (templateAnalysis?.fields.some((field) => field.key === mappedField.key)) {
      return formFields[mappedField.key] || ''
    }
    return customFields.find((field) => field.key === mappedField.key)?.value || ''
  }

  const refreshData = async () => {
    const [
      dashboardResponse,
      templatesResponse,
      documentsResponse,
      categoriesResponse,
      emailRecipientsResponse,
      emailTemplatesResponse,
    ] = await Promise.all([
      axios.get(`${API_URL}/dashboard`),
      axios.get(`${API_URL}/templates`),
      axios.get(`${API_URL}/documents`),
      axios.get(`${API_URL}/categories`),
      axios.get(`${API_URL}/email/recipients`),
      axios.get(`${API_URL}/email/templates`),
    ])

    if (
      !dashboardResponse.data ||
      typeof dashboardResponse.data !== 'object' ||
      !Array.isArray(templatesResponse.data) ||
      !Array.isArray(documentsResponse.data) ||
      !Array.isArray(categoriesResponse.data) ||
      !Array.isArray(emailRecipientsResponse.data) ||
      !Array.isArray(emailTemplatesResponse.data)
    ) {
      throw new Error('API mengembalikan data dengan format yang tidak valid.')
    }

    setDashboard(dashboardResponse.data)
    setTemplates(templatesResponse.data)
    setDocuments(documentsResponse.data)
    setCategories(categoriesResponse.data)
    setEmailRecipients(emailRecipientsResponse.data)
    setEmailTemplates(emailTemplatesResponse.data)
  }

  useEffect(() => {
    const fetchData = async () => {
      try {
        await refreshData()
      } catch (error) {
        console.error('Unable to load DocuFill data', error)
        setNotice(
          error.message || 'Data tidak dapat dimuat. Periksa koneksi ke server lalu muat ulang halaman.',
        )
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [])

  const stats = useMemo(
    () => [
      {
        label: 'Total template',
        value: dashboard.total_templates,
        icon: LayoutGrid,
        accent: 'bg-brand-50 text-brand-700',
      },
      {
        label: 'Total dokumen',
        value: dashboard.total_documents,
        icon: FileText,
        accent: 'bg-sky-50 text-sky-700',
      },
      {
        label: 'Kategori',
        value: dashboard.total_categories,
        icon: FolderKanban,
        accent: 'bg-violet-50 text-violet-700',
      },
      {
        label: 'Dokumen terbaru',
        value: dashboard.latest_documents?.length || 0,
        icon: FilePlus,
        accent: 'bg-emerald-50 text-emerald-700',
      },
    ],
    [dashboard],
  )
  const popularTemplates = useMemo(() => {
    const counts = documents.reduce((result, document) => {
      const name = document.template_name || 'Template tidak diketahui'
      result[name] = (result[name] || 0) + 1
      return result
    }, {})
    return Object.entries(counts)
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, 5)
  }, [documents])

  const navigate = (item) => {
    setActiveSection(item.target)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    setTheme(nextTheme)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme)
    } catch (error) {
      console.error('Unable to save theme preference', error)
      setNotice('Tema berhasil diubah, tetapi preferensi tema tidak dapat disimpan di browser ini.')
    }
  }

  const saveWallpaper = (nextWallpaper) => {
    try {
      localStorage.setItem(WALLPAPER_STORAGE_KEY, JSON.stringify(nextWallpaper))
      setWallpaper(nextWallpaper)
      setDialog(null)
      setNotice('Wallpaper berhasil diperbarui di browser ini.')
    } catch (error) {
      console.error('Unable to save wallpaper preference', error)
      setNotice('Wallpaper tidak dapat disimpan. Coba gambar yang lebih kecil atau pilihan lain.')
    }
  }

  const uploadWallpaper = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setNotice('Pilih gambar JPG, PNG, atau WebP.')
      return
    }
    if (file.size > 12 * 1024 * 1024) {
      setNotice('Ukuran gambar wallpaper maksimal 12 MB.')
      return
    }

    setWallpaperBusy(true)
    let bitmap
    try {
      bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 1920 / bitmap.width, 1200 / bitmap.height)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Browser tidak dapat memproses gambar wallpaper.')
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const textColor = getWallpaperTextColor(canvas)

      let value = canvas.toDataURL('image/jpeg', 0.78)
      if (value.length > 3_500_000) {
        value = canvas.toDataURL('image/jpeg', 0.62)
      }
      if (value.length > 3_500_000) {
        throw new Error('Gambar masih terlalu besar setelah dikompres. Pilih gambar yang lebih kecil.')
      }
      saveWallpaper({ type: 'image', value, textColor })
    } catch (error) {
      console.error('Unable to process wallpaper image', error)
      setNotice(error.message || 'Gambar wallpaper tidak dapat diproses.')
    } finally {
      bitmap?.close()
      setWallpaperBusy(false)
    }
  }

  const activePreset =
    wallpaperPresets.find((preset) => preset.id === wallpaper.value) || wallpaperPresets[0]
  const activeWallpaper = {
    backgroundColor:
      wallpaper.type === 'image'
        ? '#e2e8f0'
        : theme === 'dark'
          ? '#131925'
          : activePreset.id === 'plain'
            ? activePreset.background
            : '#e2e8f0',
    backgroundImage:
      wallpaper.type === 'image'
        ? theme === 'dark'
          ? `linear-gradient(rgba(2, 6, 23, 0.32), rgba(2, 6, 23, 0.32)), url("${wallpaper.value}")`
          : `url("${wallpaper.value}")`
        : activePreset.id === 'plain'
          ? 'none'
          : theme === 'dark'
            ? `linear-gradient(rgba(2, 6, 23, 0.86), rgba(2, 6, 23, 0.86)), ${activePreset.background}`
            : activePreset.background,
    backgroundPosition: 'center',
    backgroundSize: 'cover',
    backgroundAttachment: 'fixed',
  }
  const wallpaperTextColor =
    theme === 'dark'
      ? '#f8fafc'
      : wallpaper.type === 'image'
        ? wallpaper.textColor || '#0f172a'
        : '#0f172a'
  const wallpaperTextShadow =
    wallpaperTextColor === '#f8fafc'
      ? '0 1px 4px rgba(0, 0, 0, 0.75)'
      : '0 1px 4px rgba(255, 255, 255, 0.85)'

  const openNewDocument = (
    template,
    nextCreationType = creationType,
    nextEmailAfterCreation = emailAfterCreation,
  ) => {
    if (!template) {
      if (!categories.length) {
        setNotice('Belum ada divisi tersedia untuk membuat dokumen.')
        return
      }
      setCreationType(nextCreationType)
      setEmailAfterCreation(nextEmailAfterCreation)
      setSelectedCategoryId('')
      setReturnToTemplatePicker(false)
      setDialog('choose-document-category')
      return
    }

    setSelectedCategoryId(String(template.category_id))
    setCreationType(nextCreationType)
    setEmailAfterCreation(nextEmailAfterCreation)
    setReturnToTemplatePicker(false)
    setFormTemplateId(String(template.id))
    setDocumentMode('create')
    setEditingDocumentId(null)
    setDocumentName('')
    setPurpose('')
    setApplicantName('')
    setApplicationDate(getTodayDateInput())
    setFolderName('')
    setEvidencePhotos([])
    setDocumentSaveError('')
    setEditingFolderName('')
    setEditingFolderPhotos([])
    setTemplateAnalysis(null)
    setAnalysisError('')
    setFormFields({})
    setCustomFields([])
    setItemRows([{}])
    setDialog('new-document')
  }

  const openTemplateFieldEditor = async (template) => {
    setEditingTemplateId(template.id)
    setTemplateCustomFields(template.custom_fields || [])
    setTemplateFieldOptions(template.field_options || {})
    setTemplateHiddenFields(template.hidden_fields || [])
    setTemplateFieldAnalysis(null)
    setTemplateAnalysisError('')
    setDialog('edit-template-fields')
    try {
      const { data } = await axios.get(`${API_URL}/templates/${template.id}/analysis`)
      setTemplateFieldAnalysis(data)
      setTemplateCustomFields(data.custom_fields || [])
      setTemplateFieldOptions(data.field_options || template.field_options || {})
      setTemplateHiddenFields(data.hidden_fields || template.hidden_fields || [])
    } catch (error) {
      console.error('Unable to load template form settings', error)
      setTemplateAnalysisError(
        error.response?.data?.detail || 'Pengaturan form template tidak dapat dimuat.',
      )
    }
  }

  const saveTemplateFields = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      await axios.patch(`${API_URL}/templates/${editingTemplateId}`, {
        review_analysis: {
          fields: templateFieldAnalysis.fields.map(({ key, label, input_type, source }) => ({
            key,
            label,
            input_type: source === 'checkbox' ? 'checkbox' : input_type,
          })),
          headers: templateFieldAnalysis.headers.map(({ key, label, input_type }) => ({
            key,
            label,
            input_type,
          })),
        },
        custom_fields: templateCustomFields,
        field_options: Object.fromEntries(
          Object.entries(templateFieldOptions).map(([key, options]) => [
            key,
            options.map((option) => option.trim()).filter(Boolean),
          ]),
        ),
        hidden_fields: templateHiddenFields,
      })
      await refreshData()
      if (returnToTemplatePicker) {
        setDialog('choose-document-template')
        setReturnToTemplatePicker(false)
      } else {
        setDialog(null)
      }
      setNotice('Pengaturan form template berhasil disimpan.')
    } catch (error) {
      console.error('Unable to save template form settings', error)
      setTemplateAnalysisError(
        error.response?.data?.detail || 'Pengaturan form template gagal disimpan.',
      )
    } finally {
      setSaving(false)
    }
  }

  const updateReviewedField = (collectionName, fieldKey, property, value) => {
    setTemplateFieldAnalysis((current) => {
      if (!current) return current
      const locationKey = collectionName === 'fields' ? 'input_cell' : 'cell'
      const editedField = current[collectionName].find((field) => field.key === fieldKey)
      const editedLocation = editedField?.[locationKey]
      const updateCollection = (items) =>
        items.map((field) =>
          field.key === fieldKey && field[locationKey] === editedLocation
            ? { ...field, [property]: value }
            : field,
        )
      return {
        ...current,
        [collectionName]: updateCollection(current[collectionName]),
        sheets: current.sheets?.map((sheet) => ({
          ...sheet,
          [collectionName]:
            sheet.sheet_name === current.sheet_name
              ? updateCollection(sheet[collectionName] || [])
              : sheet[collectionName],
        })),
      }
    })
  }

  const updateSpreadsheetFieldValue = (field, value) => {
    setFormFields((current) => {
      const next = { ...current, [field.key]: value }
      for (const dependentField of templateAnalysis?.fields || []) {
        if (dependentField.validation?.parent_cell === field.input_cell) {
          next[dependentField.key] = ''
        }
      }
      return next
    })
  }

  const removeTemplateField = (fieldKey) => {
    setTemplateHiddenFields((current) =>
      current.includes(fieldKey) ? current : [...current, fieldKey],
    )
    setTemplateFieldOptions((current) => {
      const next = { ...current }
      delete next[fieldKey]
      return next
    })
  }

  const restoreTemplateField = (fieldKey) => {
    setTemplateHiddenFields((current) => current.filter((key) => key !== fieldKey))
  }

  useEffect(() => {
    if (dialog !== 'new-document' || !formTemplateId || documentMode !== 'create') {
      return undefined
    }
    if (templateAnalysis) return undefined

    let active = true
    axios
      .get(`${API_URL}/templates/${formTemplateId}/analysis`)
      .then(({ data }) => {
        if (!active) return
        setTemplateAnalysis(data)
        setFormFields(
          Object.fromEntries(
            data.fields.map((field) => [
              field.key,
              field.source === 'checkbox' || field.input_type === 'checkbox'
                ? []
                : getSubmissionFieldType(field.label) === 'applicationDate'
                  ? getTodayDateInput()
                  : '',
            ]),
          ),
        )
        setCustomFields(
          (data.custom_fields || []).map((field) => ({
            ...field,
            value:
              field.input_type === 'checkbox'
                ? []
                : getSubmissionFieldType(field.label) === 'applicationDate'
                  ? getTodayDateInput()
                  : '',
          })),
        )
        setItemRows([{}])
      })
      .catch((error) => {
        if (!active) return
        console.error('Unable to analyze spreadsheet template', error)
        setAnalysisError(
          error.response?.data?.detail || 'Template Excel tidak dapat dianalisis.',
        )
      })

    return () => {
      active = false
    }
  }, [dialog, formTemplateId, documentMode, templateAnalysis])

  const exportReport = () => {
    const rows = [
      ['Nama', 'Kategori', 'Template', 'Status', 'Dibuat oleh', 'Tanggal'],
      ...documents.map((document) => [
        document.name,
        document.category || '',
        document.template_name || '',
        document.status || '',
        document.created_by || '',
        document.created_at || '',
      ]),
    ]
    const csv = rows
      .map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(','))
      .join('\r\n')
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'docufill-documents.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const documentFormSnapshot = JSON.stringify([documentName, formFields, customFields, itemRows])
  const savePhotosOnly = documentMode === 'edit' && editingFolderName && evidencePhotos.length > 0 &&
    documentFormSnapshot === savedDocumentForm

  const generateDocument = async (event) => {
    event.preventDefault()
    if (saving) return
    setDocumentSaveError('')
    if (!templateAnalysis) {
      setDocumentSaveError('Analisis template belum selesai.')
      return
    }

    let submissionData
    let outputName = documentName
    if (
      (documentMode === 'edit' && editingFolderName) ||
      (documentMode === 'create' && creationType === 'folder')
    ) {
      const currentPhotoCount =
        documentMode === 'edit' ? editingFolderPhotos.length : 0
      const currentPhotoBytes =
        documentMode === 'edit'
          ? editingFolderPhotos.reduce((total, photo) => total + photo.size, 0)
          : 0
      if (currentPhotoCount + evidencePhotos.length > MAX_FOLDER_PHOTOS) {
        setDocumentSaveError(`Maksimal ${MAX_FOLDER_PHOTOS} foto untuk setiap folder.`)
        return
      }
      if (evidencePhotos.some((photo) => photo.file.size > 8 * 1024 * 1024)) {
        setDocumentSaveError('Ukuran setiap foto maksimal 8 MB.')
        return
      }
      const newPhotoBytes = evidencePhotos.reduce((total, photo) => total + photo.file.size, 0)
      if (currentPhotoBytes + newPhotoBytes > 30 * 1024 * 1024) {
        setDocumentSaveError('Total ukuran foto maksimal 30 MB.')
        return
      }
    }

    const isFolderCreation = documentMode === 'create' && creationType === 'folder'
    if (documentMode === 'create') {
      const trimmedFolderName = folderName.trim()
      if (isFolderCreation && !trimmedFolderName) {
        setDocumentSaveError('Isi nama folder dokumen terlebih dahulu.')
        return
      }
      if (isFolderCreation && (
        trimmedFolderName.length > 120 ||
        /[/\\<>:"|?*]/.test(trimmedFolderName) ||
        Array.from(trimmedFolderName).some((character) => character.charCodeAt(0) < 32) ||
        /[. ]$/.test(trimmedFolderName) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(trimmedFolderName) ||
        ['.', '..'].includes(trimmedFolderName)
      )) {
        setDocumentSaveError('Nama folder berisi karakter yang tidak diizinkan.')
        return
      }
      submissionData = {
        purpose: String(getCurrentSubmissionValue('purpose') || '').trim(),
        applicantName: String(getCurrentSubmissionValue('applicantName') || '').trim(),
        applicationDate: String(getCurrentSubmissionValue('applicationDate') || '').trim(),
      }
      if (
        !submissionData.purpose ||
        !submissionData.applicantName ||
        !submissionData.applicationDate
      ) {
        setDocumentSaveError('Isi tujuan pengajuan, nama pemohon, dan tanggal pengajuan terlebih dahulu.')
        return
      }
      outputName = buildSubmissionName(submissionData)
    }

    const items = itemRows.filter((item) =>
      Object.values(item).some((value) => String(value || '').trim()),
    )
    if (!items.length && !savePhotosOnly) {
      setDocumentSaveError('Isi setidaknya satu baris item sebelum menyimpan dokumen.')
      return
    }

    const selectedTemplate = spreadsheetTemplates.find(
      (template) => String(template.id) === formTemplateId,
    )
    const payload = {
      template_id: formTemplateId ? Number(formTemplateId) : undefined,
      name: outputName,
      category: selectedTemplate?.category_name || '',
      fields: formFields,
      custom_fields: customFields,
      items,
    }
    if (submissionData) {
      payload.purpose = submissionData.purpose
      payload.applicant_name = submissionData.applicantName
      payload.application_date = submissionData.applicationDate
      for (const [key, value] of Object.entries(submissionData)) {
        const mappedField = submissionFields[key]
        if (!mappedField) continue
        if (templateAnalysis.fields.some((field) => field.key === mappedField.key)) {
          payload.fields[mappedField.key] = value
        } else {
          payload.custom_fields = payload.custom_fields.map((field) =>
            field.key === mappedField.key ? { ...field, value } : field,
          )
        }
      }
    }

    setSaving(true)
    try {
      let generatedDocument
      if (documentMode === 'edit') {
        if (!savePhotosOnly) {
          generatedDocument = await axios.put(
            `${API_URL}/documents/${editingDocumentId}`,
            payload,
          )
          setSavedDocumentForm(documentFormSnapshot)
        }
        if (editingFolderName && evidencePhotos.length) {
          const formData = new FormData()
          appendPhotoUploads(formData, evidencePhotos)
          try {
            await axios.post(
              `${API_URL}/documents/${editingDocumentId}/photos`,
              formData,
            )
          } catch (error) {
            console.error('Unable to add photos to document folder', error)
            const detail = error.response?.data?.detail
            const message = typeof detail === 'string' ? detail
              : error.response?.status === 413 ? 'Server menolak ukuran kiriman foto.'
              : 'Foto tambahan gagal disimpan. Coba simpan kembali.'
            setDocumentSaveError(savePhotosOnly ? message : `Excel sudah diperbarui. ${message}`)
            return
          }
          setEvidencePhotos([])
        }
      } else if (documentMode === 'copy') {
        generatedDocument = await axios.post(
          `${API_URL}/documents/${editingDocumentId}/copy`,
          payload,
        )
      } else {
        if (isFolderCreation) {
          const formData = new FormData()
          formData.append('payload', JSON.stringify(payload))
          formData.append('folder_name', folderName.trim())
          appendPhotoUploads(formData, evidencePhotos)
          generatedDocument = await axios.post(
            `${API_URL}/documents/generate-folder`,
            formData,
          )
        } else {
          generatedDocument = await axios.post(`${API_URL}/documents/generate`, payload)
        }
      }
      await refreshData()
      if (isFolderCreation) {
        const { data: preview } = await axios.get(
          `${API_URL}/documents/${generatedDocument.data.id}/folder-preview`,
        )
        setFolderPreview(preview)
        setDownloadedPreviewId(null)
        setFolderWorkflowStep('review')
        setFolderWorkflowError('')
        setSelectedEmailRecipients([])
        setEmailTemplateAppliedKey('')
        setEmailSubject('')
        setEmailBody('')
        setDialog('folder-workflow')
        setNotice(
          `Folder "${preview.folder_name}" dibuat. Periksa isi Excel dan foto sebelum melanjutkan.`,
        )
      } else if (documentMode === 'create') {
        setFolderPreview({
          id: generatedDocument.data.id,
          template_id: Number(formTemplateId),
          folder_name: null,
          document_name: generatedDocument.data.name || outputName,
          template_name: selectedTemplate?.name || '',
          sheet_name: templateAnalysis.sheet_name || '',
          excel_url: generatedDocument.data.file_path || '',
          fields: templateAnalysis.fields
            .filter((field) => !templateAnalysis.hidden_fields?.includes(field.key))
            .map((field) => ({
              key: field.key,
              label: field.label,
              value: Array.isArray(formFields[field.key])
                ? formFields[field.key].join(', ')
                : formFields[field.key] || '',
            })),
          custom_fields: customFields.map((field) => ({
            key: field.key,
            label: field.label,
            value: Array.isArray(field.value) ? field.value.join(', ') : field.value || '',
          })),
          headers: templateAnalysis.headers || [],
          items,
          photos: [],
        })
        setDownloadedPreviewId(null)
        setFolderWorkflowStep('review')
        setFolderWorkflowError('')
        setSelectedEmailRecipients([])
        setEmailTemplateAppliedKey('')
        setEmailSubject('')
        setEmailBody('')
        setDialog('folder-workflow')
        setNotice('Dokumen berhasil dibuat. Periksa isi Excel sebelum melanjutkan.')
      } else {
        const { data: preview } = await axios.get(
          `${API_URL}/documents/${generatedDocument?.data.id ?? editingDocumentId}/folder-preview`,
        )
        setFolderPreview(preview)
        setDownloadedPreviewId(null)
        setFolderWorkflowStep('review')
        setFolderWorkflowError('')
        setSelectedEmailRecipients([])
        setEmailTemplateAppliedKey('')
        setEmailSubject('')
        setEmailBody('')
        setDialog('folder-workflow')
        setNotice(
          documentMode === 'edit'
            ? 'Perubahan berhasil disimpan. Periksa dokumen sebelum mengirim email.'
            : 'Salinan berhasil dibuat. Periksa dokumen sebelum mengirim email.',
        )
      }
    } catch (error) {
      console.error('Unable to generate document', error)
      const detail = error.response?.data?.detail
      setDocumentSaveError(typeof detail === 'string' ? detail
        : error.response?.status === 413 ? 'Server menolak ukuran kiriman foto.'
        : 'Proses penyimpanan atau pemuatan pratinjau gagal. Periksa daftar dokumen sebelum mencoba lagi.')
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => requestWord(API_URL, '/templates'))
      .then(({ data }) => { if (active) setWordTemplates(data) })
      .catch(() => { if (active) setNotice('Daftar template Word gagal dimuat.') })
    return () => { active = false }
  }, [])

  const updateWordCatalog = (master) => {
    setWordTemplates((current) => [master, ...current.filter((item) => item.id !== master.id)])
  }

  const openWordTemplate = async (template, mode) => {
    try {
      const { data } = await requestWord(API_URL, '/templates/' + template.id)
      setWordMaster(data)
      setDialog(mode)
    } catch {
      setNotice('Template Word gagal dibuka.')
    }
  }

  const deleteWordTemplate = async (template) => {
    if (!window.confirm('Hapus template "' + template.name + '"?')) return
    setDeletingTemplateId(template.id)
    try {
      await requestWord(API_URL, '/templates/' + template.id, { method: 'delete' })
      setWordTemplates((current) => current.filter((item) => item.id !== template.id))
      setNotice('Template Word berhasil dihapus.')
    } catch {
      setNotice('Template Word gagal dihapus.')
    } finally {
      setDeletingTemplateId(null)
    }
  }

  const downloadWordTemplate = async (template) => {
    try {
      const response = await requestWord(API_URL, '/templates/' + template.id + '/download', { responseType: 'blob' })
      saveDownload(response, template.name + '.docx')
    } catch {
      setNotice('Template Word gagal diunduh.')
    }
  }

  const openTemplateUpload = () => {
    setReturnToTemplatePicker(false)
    setTemplateUploadError('')
    setDialog('upload-template')
  }

  const uploadTemplate = async (event) => {
    event.preventDefault()
    setTemplateUploadError('')
    const formData = new FormData(event.currentTarget)
    const uploadedCategoryId = String(formData.get('category_id') || '')
    const filename = formData.get('file')?.name?.toLowerCase() || ''
    if (!filename.endsWith('.xlsx') && !filename.endsWith('.docx')) {
      setTemplateUploadError('Pilih file template Excel (.xlsx) atau Word (.docx).')
      return
    }
    setSaving(true)
    try {
      if (filename.endsWith('.docx')) {
        const category = categories.find((item) => String(item.id) === uploadedCategoryId)
        if (!category) {
          setTemplateUploadError('Pilih divisi template.')
          return
        }
        formData.set('category', category.name)
        const { data } = await requestWord(API_URL, '/templates', { method: 'post', data: formData })
        updateWordCatalog(data)
        if (returnToTemplatePicker) setSelectedCategoryId(uploadedCategoryId)
        else setSelectedTemplateDivisionId('all')
        setWordMaster(data)
        setDialog('map-word-template')
        return
      }
      const { data } = await axios.post(`${API_URL}/templates`, formData)
      setTemplates((current) => [
        data,
        ...current.filter((template) => template.id !== data.id),
      ])
      setDashboard((current) => ({
        ...current,
        total_templates: current.total_templates + 1,
      }))
      if (!returnToTemplatePicker) {
        setSelectedTemplateDivisionId('all')
      }
      let refreshFailed = false
      try {
        await refreshData()
      } catch (error) {
        refreshFailed = true
        console.error('Template was uploaded, but the dashboard refresh failed', error)
      }
      if (data.analysis?.version === 2) {
        if (returnToTemplatePicker && uploadedCategoryId) {
          setSelectedCategoryId(uploadedCategoryId)
        }
        await openTemplateFieldEditor(data)
      } else {
        setReturnToTemplatePicker(false)
        setDialog(null)
      }
      setNotice(
        refreshFailed
          ? 'Template berhasil diunggah dan ditambahkan. Sebagian data lain gagal diperbarui.'
          : 'Template berhasil diunggah.',
      )
    } catch (error) {
      console.error('Unable to upload template', error)
      const detail = error.response?.data?.detail
      const fallback = error.response
        ? `Template gagal diunggah (HTTP ${error.response.status}).`
        : 'Server tidak dapat dijangkau. Periksa koneksi lalu coba lagi.'
      setTemplateUploadError(typeof detail === 'string' ? detail : fallback)
    } finally {
      setSaving(false)
    }
  }

  const updateItemValue = (rowIndex, key, value) => {
    setItemRows((currentRows) =>
      currentRows.map((row, index) => (index === rowIndex ? { ...row, [key]: value } : row)),
    )
  }

  const appendEvidencePhotos = (event) => {
    const files = Array.from(event.currentTarget.files || [])
    event.currentTarget.value = ''
    setDocumentSaveError('')
    const selectedKeys = new Set(evidencePhotos.map(({ file }) => evidencePhotoKey(file)))
    const firstNewFile = files.find((file) => !selectedKeys.has(evidencePhotoKey(file)))
    if (firstNewFile) revealAdded(event, evidencePhotoKey(firstNewFile))
    setEvidencePhotos((current) => {
      const selected = new Set(current.map(({ file }) => evidencePhotoKey(file)))
      const additions = files.filter((photo) => {
        const key = evidencePhotoKey(photo)
        if (selected.has(key)) return false
        selected.add(key)
        return true
      })
      return [...current, ...additions.map((file) => {
        const dot = file.name.lastIndexOf('.')
        const extension = dot > 0 ? file.name.slice(dot) : ''
        return { file, name: extension ? file.name.slice(0, dot) : file.name, extension }
      })]
    })
  }

  const openStoredDocument = async (item, mode) => {
    setOpeningDocumentId(item.id)
    try {
      const { data } = await axios.get(`${API_URL}/documents/${item.id}/form`)
      const { data: folderData } =
        mode === 'edit' && item.folder_name
          ? await axios.get(`${API_URL}/documents/${item.id}/folder-preview`)
          : { data: null }
      setFormTemplateId(data.template_id ? String(data.template_id) : '')
      setDocumentMode(mode)
      setEditingDocumentId(item.id)
      setDocumentName(mode === 'copy' ? `${data.name} - Salinan` : data.name)
      setEvidencePhotos([])
      setEditingFolderName(folderData?.folder_name || '')
      setEditingFolderPhotos(folderData?.photos || [])
      setTemplateAnalysis({ ...data.analysis, template_name: data.template_name })
      setAnalysisError('')
      setFormFields(data.fields)
      setCustomFields(data.custom_fields || [])
      setItemRows(data.items.length ? data.items : [{}])
      setSavedDocumentForm(JSON.stringify([
        data.name, data.fields, data.custom_fields || [], data.items.length ? data.items : [{}],
      ]))
      setDocumentSaveError('')
      setDialog('new-document')
    } catch (error) {
      console.error(`Unable to ${mode} generated document`, error)
      setNotice(
        error.response?.data?.detail || 'Data form dokumen tidak dapat dibuka untuk diedit.',
      )
    } finally {
      setOpeningDocumentId(null)
    }
  }

  const deleteTemplate = async (template) => {
    const confirmed = window.confirm(
      `Hapus template "${template.name}"? Dokumen yang sudah dibuat tidak akan dihapus.`,
    )
    if (!confirmed) return

    setDeletingTemplateId(template.id)
    try {
      await axios.delete(`${API_URL}/templates/${template.id}`)
      setTemplates((currentTemplates) =>
        currentTemplates.filter((item) => item.id !== template.id),
      )
      setDashboard((currentDashboard) => ({
        ...currentDashboard,
        total_templates: Math.max(0, currentDashboard.total_templates - 1),
      }))
      setNotice(`Template "${template.name}" berhasil dihapus.`)
    } catch (error) {
      console.error('Unable to delete template', error)
      setNotice(error.response?.data?.detail || 'Template gagal dihapus. Silakan coba lagi.')
    } finally {
      setDeletingTemplateId(null)
    }
  }

  const deleteDocument = async (item) => {
    const confirmed = window.confirm(`Hapus dokumen "${item.name}"?`)
    if (!confirmed) return

    setDeletingDocumentId(item.id)
    try {
      await axios.delete(`${API_URL}/documents/${item.id}`)
      setDocuments((currentDocuments) =>
        currentDocuments.filter((document) => document.id !== item.id),
      )
      setDashboard((currentDashboard) => ({
        ...currentDashboard,
        total_documents: Math.max(0, currentDashboard.total_documents - 1),
        latest_documents: currentDashboard.latest_documents.filter(
          (document) => document.id !== item.id,
        ),
      }))
      setNotice(`Dokumen "${item.name}" berhasil dihapus.`)
    } catch (error) {
      console.error('Unable to delete document', error)
      setNotice(error.response?.data?.detail || 'Dokumen gagal dihapus. Silakan coba lagi.')
    } finally {
      setDeletingDocumentId(null)
    }
  }

  const openFolderReview = async (item) => {
    setOpeningDocumentId(item.id)
    try {
      const { data } = await axios.get(`${API_URL}/documents/${item.id}/folder-preview`)
      setFolderPreview(data)
      setDownloadedPreviewId(null)
      setFolderWorkflowStep('review')
      setFolderWorkflowError('')
      setSelectedEmailRecipients([])
      setEmailTemplateAppliedKey('')
      setEmailSubject('')
      setEmailBody('')
      setDialog('folder-workflow')
    } catch (error) {
      console.error('Unable to preview document folder', error)
      setNotice(error.response?.data?.detail || 'Isi folder tidak dapat dimuat.')
    } finally {
      setOpeningDocumentId(null)
    }
  }

  const downloadFolderPreviewFile = () => {
    if (!folderPreview) return
    const isFolder = Boolean(folderPreview.folder_name)
    const downloadLink = document.createElement('a')
    downloadLink.href = isFolder
      ? `${API_URL}/documents/${folderPreview.id}/download-folder`
      : apiAssetUrl(folderPreview.excel_url)
    downloadLink.download = isFolder
      ? `${folderPreview.folder_name}.zip`
      : `${folderPreview.document_name}.xlsx`
    downloadLink.rel = 'noopener'
    document.body.append(downloadLink)
    downloadLink.click()
    downloadLink.remove()
    setDownloadedPreviewId(folderPreview.id)
  }

  const openFolderEmailDraft = (event) => {
    event.preventDefault()
    if (!folderPreview || !selectedEmailRecipients.length) {
      setFolderWorkflowError('Pilih setidaknya satu alamat email penerima.')
      return
    }
    const recipient = selectedEmailRecipients.join(',')
    const gmailUrl = new URL('https://mail.google.com/mail/')
    gmailUrl.searchParams.set('view', 'cm')
    gmailUrl.searchParams.set('fs', '1')
    gmailUrl.searchParams.set('to', recipient)
    gmailUrl.searchParams.set('su', emailSubject.trim())
    gmailUrl.searchParams.set('body', emailBody.trim())
    if (gmailUrl.toString().length > 8000) {
      setFolderWorkflowError('Isi email terlalu panjang untuk dibuka di Gmail. Persingkat pesannya.')
      return
    }

    setFolderWorkflowError('')
    downloadFolderPreviewFile()
    const draftUrl = gmailUrl.toString()
    window.open(draftUrl, '_blank', 'noopener,noreferrer')
    setGmailDraftUrl(draftUrl)
  }

  const continueToEmail = () => {
    setGmailDraftUrl('')
    const applicationKey = `${folderPreview?.id}:${matchedEmailTemplate?.id || 'no-template'}`
    if (emailTemplateAppliedKey !== applicationKey) {
      if (matchedEmailTemplate) {
        setSelectedEmailRecipients(matchedEmailTemplate.recipients || [])
        let subject = matchedEmailTemplate.subject || ''
        if (folderPreview?.document_name) {
          subject = subject.includes('{document_name}')
            ? subject.replaceAll('{document_name}', folderPreview.document_name)
            : subject.includes(folderPreview.document_name)
              ? subject
              : `${subject.trim()} - ${folderPreview.document_name}`
        }
        setEmailSubject(subject)
        setEmailBody(matchedEmailTemplate.body || '')
      } else {
        setSelectedEmailRecipients([])
        setEmailSubject(folderPreview?.document_name || '')
        setEmailBody('')
      }
      setEmailTemplateAppliedKey(applicationKey)
    }
    setFolderWorkflowStep('email')
  }

  const addEmailRecipient = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      await axios.post(`${API_URL}/email/recipients`, { email: newRecipientEmail })
      setNewRecipientEmail('')
      await refreshData()
      setNotice('Alamat email berhasil ditambahkan.')
    } catch (error) {
      console.error('Unable to save email recipient', error)
      setNotice(error.response?.data?.detail || 'Alamat email gagal ditambahkan.')
    } finally {
      setSaving(false)
    }
  }

  const deleteEmailRecipient = async (recipient) => {
    if (!window.confirm(`Hapus alamat email "${recipient.email}" dari pilihan?`)) return
    try {
      await axios.delete(`${API_URL}/email/recipients/${recipient.id}`)
      setSelectedEmailRecipients((current) =>
        current.filter((email) => email !== recipient.email),
      )
      setEmailTemplateForm((current) => ({
        ...current,
        recipients: current.recipients.filter((email) => email !== recipient.email),
      }))
      await refreshData()
      setNotice('Alamat email berhasil dihapus.')
    } catch (error) {
      console.error('Unable to delete email recipient', error)
      setNotice(error.response?.data?.detail || 'Alamat email gagal dihapus.')
    }
  }

  const openEmailTemplateForm = (template = null) => {
    setEditingEmailTemplateId(template?.id || null)
    setEmailTemplateForm({
      name: template?.name || '',
      document_template_id: template?.document_template_id
        ? String(template.document_template_id)
        : '',
      recipients: template?.recipients || [],
      subject: template?.subject || '{document_name}',
      body: template?.body || '',
    })
    setDialog('email-template')
  }

  const saveEmailTemplate = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      if (editingEmailTemplateId) {
        await axios.put(
          `${API_URL}/email/templates/${editingEmailTemplateId}`,
          emailTemplateForm,
        )
      } else {
        await axios.post(`${API_URL}/email/templates`, emailTemplateForm)
      }
      await refreshData()
      setDialog(null)
      setNotice('Template email berhasil disimpan.')
    } catch (error) {
      console.error('Unable to save email template', error)
      setNotice(error.response?.data?.detail || 'Template email gagal disimpan.')
    } finally {
      setSaving(false)
    }
  }

  const deleteEmailTemplate = async (template) => {
    if (!window.confirm(`Hapus template email "${template.name}"?`)) return
    try {
      await axios.delete(`${API_URL}/email/templates/${template.id}`)
      await refreshData()
      setNotice('Template email berhasil dihapus.')
    } catch (error) {
      console.error('Unable to delete email template', error)
      setNotice(error.response?.data?.detail || 'Template email gagal dihapus.')
    }
  }

  return (
    <div
      className={`workspace min-h-screen text-slate-800 ${theme === 'dark' ? 'app-theme-dark' : ''}`}
      style={{ ...activeWallpaper, color: wallpaperTextColor }}
    >
      <div className="flex min-h-screen">
        <aside className="workspace-sidebar hidden lg:flex">
          <div>
            <div className="workspace-brand flex items-center gap-3">
              <BrandLogo />
              <div>
                <p className="text-xl font-bold tracking-tight">DocuFill</p>
              </div>
            </div>

            <nav className="workspace-navigation space-y-1" aria-label="Navigasi utama">
              {navigation.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => navigate(item)}
                  aria-current={
                    activeSection === item.target ||
                    (item.target === 'templates' && activeSection === 'email-templates')
                      ? 'page'
                      : undefined
                  }
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition ${
                    activeSection === item.target
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <item.icon size={18} />
                  {item.label}
                </button>
              ))}
            </nav>
          </div>

        </aside>

        <main className="workspace-main min-w-0 flex-1">
          <header
            className="workspace-header"
            style={{
              backgroundColor:
                wallpaperTextColor === '#f8fafc'
                  ? 'rgba(24, 30, 46, 0.93)'
                  : 'rgba(255, 255, 255, 0.9)',
              borderColor:
                wallpaperTextColor === '#f8fafc'
                  ? 'rgba(204, 204, 237, 0.18)'
                  : 'rgba(70, 65, 115, 0.13)',
            }}
          >
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <h1
                  className="workspace-title"
                  tabIndex={-1}
                  style={{ color: wallpaperTextColor, textShadow: wallpaperTextShadow }}
                >
                  {pageTitles[activeSection]}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-pressed={theme === 'dark'}
                  aria-label={`Beralih ke mode ${theme === 'dark' ? 'terang' : 'gelap'}`}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/90 px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:border-slate-300"
                >
                  {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                  Mode {theme === 'dark' ? 'terang' : 'gelap'}
                </button>
                {activeSection === 'dashboard' && (
                  <button
                    type="button"
                    onClick={() => setDialog('wallpaper')}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/90 px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:border-slate-300"
                  >
                    <Image size={16} />
                    Wallpaper
                  </button>
                )}
                {['documents', 'all-documents'].includes(activeSection) && (
                  <button
                    type="button"
                    onClick={exportReport}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:border-slate-300"
                  >
                    Ekspor laporan
                  </button>
                )}
                {activeSection === 'documents' && (
                  <button
                    type="button"
                    onClick={() => openNewDocument(null, 'document', false)}
                    className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-brand-600/20 hover:bg-brand-700"
                  >
                    <FilePlus size={16} />
                    Buat dokumen
                  </button>
                )}
                {activeSection === 'templates' && (
                  <button
                    type="button"
                    onClick={openTemplateUpload}
                    className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-brand-600/20 hover:bg-brand-700"
                  >
                    <Plus size={16} />
                    Tambah template
                  </button>
                )}
                {activeSection === 'email-templates' && (
                  <button
                    type="button"
                    onClick={() => openEmailTemplateForm()}
                    className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-brand-600/20 hover:bg-brand-700"
                  >
                    <Plus size={16} />
                    Template email
                  </button>
                )}
              </div>
            </div>
            <nav
              className="workspace-mobile-nav mt-4 grid grid-cols-2 gap-2 sm:flex lg:hidden"
              aria-label="Navigasi utama"
            >
              {navigation.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => navigate(item)}
                  aria-current={
                    activeSection === item.target ||
                    (item.target === 'templates' && activeSection === 'email-templates')
                      ? 'page'
                      : undefined
                  }
                  className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium shadow-sm ${
                    activeSection === item.target
                      ? 'bg-brand-600 text-white'
                      : 'bg-white text-slate-700'
                  }`}
                >
                  <item.icon size={16} className="shrink-0" aria-hidden="true" />
                  {item.label}
                </button>
              ))}
            </nav>
          </header>

          {notice && (
            <div
              role="status"
              className="workspace-notice mb-6 flex items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900"
            >
              {notice}
              <button type="button" onClick={() => setNotice('')} aria-label="Tutup pemberitahuan">
                <X size={18} />
              </button>
            </div>
          )}

          {loading ? (
            <div role="status" className="workspace-loading card flex items-center gap-3 text-sm text-slate-600">
              <span aria-hidden="true" />
              Memuat data DocuFill…
            </div>
          ) : activeSection === 'dashboard' ? (
            <section className="space-y-6">
              <section className="workspace-welcome">
                <div>
                  <h2>Mulai dari template Anda</h2>
                  <p>Pilih template untuk mengisi dokumen. Jika belum ada, unggah file Word atau Excel.</p>
                  <div className="workspace-welcome-actions">
                    <button type="button" onClick={() => openNewDocument(null, 'document', false)}>
                      <FilePlus size={18} aria-hidden="true" /> Buat dokumen
                    </button>
                    <button type="button" onClick={openTemplateUpload}>
                      <Plus size={18} aria-hidden="true" /> Tambah template
                    </button>
                  </div>
                </div>
                <div className="workspace-welcome-art" aria-hidden="true">
                  <FileText size={56} strokeWidth={1.25} />
                  <Files size={56} strokeWidth={1.25} />
                </div>
              </section>
              <section aria-label="Ringkasan dokumen" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {stats.map(({ label, value, icon: Icon, accent }) => (
                  <div key={label} className="workspace-metric card">
                    <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${accent}`}>
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm text-slate-500">{label}</p>
                      <p className="text-2xl font-semibold leading-tight tabular-nums text-slate-900">{value}</p>
                    </div>
                  </div>
                ))}
              </section>
              <section className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
                <div className="card">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium uppercase tracking-[0.16em] text-slate-500">
                        Aktivitas
                      </p>
                      <h3 className="text-xl font-semibold text-slate-900">
                        Riwayat dokumen terbaru
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(navigation.find((item) => item.target === 'all-documents'))}
                      className="shrink-0 text-sm font-medium text-brand-700 hover:underline"
                    >
                      Lihat semua
                    </button>
                  </div>
                  {dashboard.latest_documents?.length ? (
                    <ul className="divide-y divide-slate-100">
                      {dashboard.latest_documents.map((item) => (
                        <li key={item.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                            <FileText size={17} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-slate-800">{item.name}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              {item.template_name || item.category || 'Dokumen'} · {formatDate(item.created_at)}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="py-5 text-sm text-slate-500">
                      Riwayat dokumen yang dibuat akan muncul di sini.
                    </p>
                  )}
                </div>

                <div className="card">
                  <div className="mb-4">
                    <p className="text-sm font-medium uppercase tracking-[0.16em] text-slate-500">
                      Statistik
                    </p>
                    <h3 className="text-xl font-semibold text-slate-900">
                      Template paling sering digunakan
                    </h3>
                  </div>
                  {popularTemplates.length ? (
                    <ol className="space-y-4">
                      {popularTemplates.map(([name, count], index) => {
                        const maximum = popularTemplates[0][1]
                        return (
                          <li key={name}>
                            <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                              <span className="truncate font-medium text-slate-700">
                                {index + 1}. {name}
                              </span>
                              <span className="shrink-0 text-slate-500">
                                {count} dokumen
                              </span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-brand-500"
                                style={{ width: `${Math.max(8, (count / maximum) * 100)}%` }}
                              />
                            </div>
                          </li>
                        )
                      })}
                    </ol>
                  ) : (
                    <p className="py-5 text-sm text-slate-500">
                      Statistik penggunaan template akan muncul setelah dokumen dibuat.
                    </p>
                  )}
                </div>
              </section>
            </section>
          ) : activeSection === 'templates' ? (
            <section className="space-y-6">
              <TemplateTabs
                activeSection={activeSection}
                onSelect={setActiveSection}
              />
              <section
                id="templates-panel"
                role="tabpanel"
                aria-labelledby="templates-tab"
                className="card"
              >
                <div className="mb-5">
                  <h2 className="text-xl font-semibold text-slate-900">Template per divisi</h2>
                  {catalogTemplates.length > 0 && (
                    <label className="mt-4 block max-w-md text-sm font-semibold text-slate-800">
                      Cari template
                      <span className="relative mt-1.5 block">
                        <Search size={17} aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 text-slate-500" />
                        <input
                          type="search"
                          value={templateQuery}
                          onChange={(event) => setTemplateQuery(event.target.value)}
                          placeholder="Cari nama template atau divisi"
                          className="min-h-11 w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm font-normal"
                        />
                      </span>
                    </label>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Filter template berdasarkan divisi"
                  className="mb-6 flex flex-wrap gap-2"
                >
                  <button
                    type="button"
                    aria-pressed={selectedTemplateDivisionId === 'all'}
                    onClick={() => setSelectedTemplateDivisionId('all')}
                    className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                      selectedTemplateDivisionId === 'all'
                        ? 'bg-brand-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-600 hover:border-brand-300'
                    }`}
                  >
                    Semua divisi <span className="ml-1 opacity-75">({catalogTemplates.length})</span>
                  </button>
                  {templateDivisions.map((division) => (
                    <button
                      key={division.id}
                      type="button"
                      aria-pressed={selectedTemplateDivisionId === String(division.id)}
                      onClick={() => setSelectedTemplateDivisionId(String(division.id))}
                      className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                        selectedTemplateDivisionId === String(division.id)
                          ? 'bg-brand-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-600 hover:border-brand-300'
                      }`}
                    >
                      {division.name}
                      <span className="ml-1 opacity-75">({division.templates.length})</span>
                    </button>
                  ))}
                </div>

                {!catalogTemplates.length && (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                    <FileText className="mx-auto text-slate-400" size={28} />
                    <p className="mt-3 font-semibold text-slate-800">Belum ada template</p>
                    <p className="mt-1 text-sm text-slate-500">
                      Tambahkan template dan pilih divisi agar mudah ditemukan.
                    </p>
                  </div>
                )}
                {catalogTemplates.length > 0 && !visibleTemplateDivisions.length && (
                  <div className="rounded-xl bg-slate-50 p-5 text-center">
                    <p className="text-sm text-slate-600">
                      {templateSearch ? 'Template tidak ditemukan. Coba kata kunci lain.' : 'Belum ada template di divisi ini.'}
                    </p>
                    <button
                      type="button"
                      className="mt-2 rounded-lg px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
                      onClick={() => {
                        setTemplateQuery('')
                        setSelectedTemplateDivisionId('all')
                      }}
                    >
                      Tampilkan semua template
                    </button>
                  </div>
                )}
                <div className="space-y-8">
                  {visibleTemplateDivisions.map((division) => (
                    <section key={division.id} className="space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                        <div>
                          <h4 className="font-semibold text-slate-900">{division.name}</h4>
                          <p className="mt-0.5 text-sm text-slate-500">
                            {division.description || 'Template untuk divisi ini.'}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
                          {division.templates.length} template
                        </span>
                      </div>
                      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {division.templates.map((template) => (
                          <div
                            key={template.id}
                            className="workspace-template-tile rounded-2xl border border-slate-200 bg-slate-50 p-4"
                          >
                            <div className="mb-3 flex items-center justify-between">
                              <span className="rounded-full bg-brand-100 px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.16em] text-brand-700">
                                {template.isWord ? 'DOCX' : template.status}
                              </span>
                              <span className="text-xs font-medium text-slate-500">
                                {template.isWord ? 'Word' : 'v' + template.version}
                              </span>
                            </div>
                            <h4 className="text-base font-semibold text-slate-900">{template.name}</h4>
                            <p className="mt-2 text-sm text-slate-600">
                              {template.description || 'Template siap dipetakan menjadi form dokumen.'}
                            </p>
                            <div className="mt-4 space-y-3 text-xs text-slate-500">
                              <div className="flex items-center justify-between">
                                <span>{division.name}</span>
                                {template.isWord || template.file_name?.toLowerCase().endsWith('.xlsx') ? (
                                  <button
                                    type="button"
                                    onClick={() => template.isWord
                                      ? openWordTemplate(template, 'fill-word-template')
                                      : openNewDocument(template, 'document', false)}
                                    className="font-medium text-brand-700"
                                  >
                                    Gunakan
                                  </button>
                                ) : (
                                  <span className="text-slate-400">
                                    Excel diperlukan untuk form otomatis
                                  </span>
                                )}
                              </div>
                              {!template.isWord && (
                                <p className="flex items-center gap-1.5">
                                  <CalendarDays size={14} />
                                  {formatDate(template.created_at)}
                                </p>
                              )}
                            </div>
                            <div className="mt-4 space-y-2 border-t border-slate-200 pt-4">
                              {(template.isWord || template.file_name?.toLowerCase().endsWith('.xlsx')) && (
                                <button
                                  type="button"
                                  onClick={() => template.isWord
                                    ? openWordTemplate(template, 'map-word-template')
                                    : openTemplateFieldEditor(template)}
                                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-2 text-left text-sm font-medium text-brand-700 hover:bg-brand-50"
                                >
                                  <Pencil size={14} />
                                  Edit form template
                                </button>
                              )}
                              {template.isWord && (
                                <button type="button" onClick={() => downloadWordTemplate(template)}
                                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-2 text-left text-sm font-medium text-brand-700 hover:bg-brand-50">
                                  <Download size={14} />
                                  Unduh template
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={deletingTemplateId !== null}
                                onClick={() => template.isWord ? deleteWordTemplate(template) : deleteTemplate(template)}
                                className="inline-flex items-center gap-2 rounded-lg border border-transparent bg-red-50 px-3 py-2 text-sm font-medium text-red-700 hover:border-current hover:bg-red-50 disabled:opacity-50"
                              >
                                <Trash2 size={14} />
                                {deletingTemplateId === template.id
                                  ? 'Menghapus…'
                                  : 'Hapus template'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </section>
            </section>
          ) : activeSection === 'documents' ? (
            <section className="card">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">
                    Documents
                  </p>
                  <h3 className="text-xl font-semibold text-slate-900">
                    Dokumen terbaru
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(navigation.find((item) => item.target === 'all-documents'))}
                  className="text-sm font-medium text-brand-700"
                >
                  Lihat semua
                </button>
              </div>
              <DocumentTable
                documents={dashboard.latest_documents || []}
                onDelete={deleteDocument}
                onEdit={(item) => openStoredDocument(item, 'edit')}
                onCopy={(item) => openStoredDocument(item, 'copy')}
                onPreviewFolder={openFolderReview}
                deletingDocumentId={deletingDocumentId}
                openingDocumentId={openingDocumentId}
              />
            </section>
          ) : activeSection === 'email-templates' ? (
            <section className="space-y-6">
              <TemplateTabs
                activeSection={activeSection}
                onSelect={setActiveSection}
              />
              <section
                id="email-templates-panel"
                role="tabpanel"
                aria-labelledby="email-templates-tab"
                className="space-y-6"
              >
              <section className="card">
                <div className="mb-5">
                  <h3 className="text-xl font-semibold text-slate-900">Alamat penerima</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Simpan alamat yang sering digunakan. Alamat dapat dipilih saat mengirim folder.
                  </p>
                </div>
                <form onSubmit={addEmailRecipient} className="mb-5 flex flex-wrap gap-3">
                  <input
                    type="email"
                    required
                    maxLength={320}
                    value={newRecipientEmail}
                    onChange={(event) => setNewRecipientEmail(event.target.value)}
                    placeholder="nama@contoh.com"
                    className="min-w-0 basis-48 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    Tambah alamat
                  </button>
                </form>
                {emailRecipients.length ? (
                  <ul className="divide-y divide-slate-100">
                    {emailRecipients.map((recipient) => (
                      <li
                        key={recipient.id}
                        className="flex items-center justify-between gap-3 py-3 text-sm"
                      >
                        <span className="break-all text-slate-700">{recipient.email}</span>
                        <button
                          type="button"
                          onClick={() => deleteEmailRecipient(recipient)}
                          className="inline-flex shrink-0 items-center gap-1 text-red-700"
                        >
                          <Trash2 size={14} />
                          Hapus
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-500">Belum ada alamat penerima tersimpan.</p>
                )}
              </section>

              <section className="card">
                <div className="mb-5">
                  <h3 className="text-xl font-semibold text-slate-900">Template email</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Template menyimpan penerima, subjek, dan isi email. Semua isian tetap bisa diedit sebelum dikirim.
                  </p>
                </div>
                {emailTemplates.length ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    {emailTemplates.map((template) => (
                      <article
                        key={template.id}
                        className="workspace-template-tile rounded-xl border border-slate-200 bg-slate-50 p-4"
                      >
                        <h4 className="font-semibold text-slate-900">{template.name}</h4>
                        <p className="mt-1 text-xs font-medium text-brand-700">
                          {template.document_category_name && `${template.document_category_name} · `}
                          {template.document_template_name || 'No data template dokumen'}
                        </p>
                        <p className="mt-2 text-xs text-slate-500">
                          Kepada: {template.recipients.join(', ')}
                        </p>
                        <p className="mt-2 text-sm font-medium text-slate-700">
                          Subjek: {template.subject}
                        </p>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">
                          {template.body}
                        </p>
                        <div className="mt-4 flex gap-4 text-sm">
                          <button
                            type="button"
                            onClick={() => openEmailTemplateForm(template)}
                            className="inline-flex items-center gap-1.5 font-medium text-brand-700"
                          >
                            <Pencil size={14} />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteEmailTemplate(template)}
                            className="inline-flex items-center gap-1.5 font-medium text-red-700"
                          >
                            <Trash2 size={14} />
                            Hapus
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">Belum ada template email.</p>
                )}
              </section>
              </section>
            </section>
          ) : (
            <section className="card">
                <h3 className="mb-4 text-xl font-semibold text-slate-900">Daftar dokumen</h3>
                <DocumentTable
                  documents={documents}
                  onDelete={deleteDocument}
                  onEdit={(item) => openStoredDocument(item, 'edit')}
                  onCopy={(item) => openStoredDocument(item, 'copy')}
                  onPreviewFolder={openFolderReview}
                  deletingDocumentId={deletingDocumentId}
                  openingDocumentId={openingDocumentId}
                />
              </section>
          )}
        </main>
      </div>

      {wordMaster && ['map-word-template', 'fill-word-template'].includes(dialog) && (
        <ITReporting key={wordMaster.id + dialog} apiUrl={API_URL} initialMaster={wordMaster}
          mode={dialog === 'map-word-template' ? 'mapping' : 'report'}
          onClose={() => {
            setDialog(returnToTemplatePicker ? 'choose-document-template' : null)
            setReturnToTemplatePicker(false)
          }}
          onSaved={(master) => {
            updateWordCatalog(master)
            setDialog(returnToTemplatePicker ? 'choose-document-template' : null)
            setReturnToTemplatePicker(false)
            setNotice('Pemetaan formulir Word disimpan.')
          }} />
      )}

      {dialog === 'choose-document-category' && (
        <Modal title="Pilih divisi" onClose={() => setDialog(null)}>
          <div className="space-y-6">
            <p className="text-sm text-slate-600">
              Pilih divisi terlebih dahulu. Setelah itu, pilih jenis dokumen dan template yang
              tersedia untuk divisi tersebut.
            </p>
            <section className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                {categories.map((category) => {
                  const templateCount = [...spreadsheetTemplates, ...catalogWordTemplates].filter(
                    (template) => String(template.category_id) === String(category.id),
                  ).length

                  return (
                    <button
                      key={category.id}
                      type="button"
                      onClick={() => {
                        setSelectedCategoryId(String(category.id))
                        setDialog('choose-document-type')
                      }}
                      className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-300 hover:bg-brand-50"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                        <FolderKanban size={18} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-slate-900">{category.name}</span>
                        <span className="mt-1 block text-sm text-slate-500">
                          {category.description || 'Template dokumen untuk divisi ini.'}
                        </span>
                        <span className="mt-3 block text-xs font-medium text-brand-700">
                          {templateCount} template
                        </span>
                      </span>
                      <ArrowUpRight className="mt-1 shrink-0 text-brand-700" size={16} />
                    </button>
                  )
                })}
              </div>
            </section>
          </div>
        </Modal>
      )}

      {dialog === 'choose-document-type' && (
        <Modal
          title={`Pilih jenis dokumen${selectedCategory ? ` · ${selectedCategory.name}` : ''}`}
          onClose={() => setDialog(null)}
        >
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setDialog('choose-document-category')}
              className="text-sm font-medium text-brand-700 hover:underline"
            >
              Kembali pilih divisi
            </button>
            <p className="text-sm text-slate-600">
              Pilih cara membuat dokumen untuk divisi {selectedCategory?.name || 'ini'}.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                {
                  id: 'document',
                  label: 'Dokumen saja',
                  description: 'Buat dokumen dari template yang tersedia.',
                  icon: FileText,
                },
                {
                  id: 'folder',
                  label: 'Folder dokumen',
                  description: 'Simpan Excel dan foto dokumentasi untuk dikirim bersama.',
                  icon: FolderKanban,
                },
              ].map((option) => {
                const OptionIcon = option.icon
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setCreationType(option.id)
                      setEmailAfterCreation(false)
                      setDialog('choose-document-template')
                    }}
                    className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-300 hover:bg-brand-50"
                  >
                    <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-brand-100 text-brand-700">
                      <OptionIcon size={18} />
                    </span>
                    <span className="block font-semibold text-slate-900">{option.label}</span>
                    <span className="mt-1 block text-xs leading-5 text-slate-500">
                      {option.description}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </Modal>
      )}

      {dialog === 'choose-document-template' && (
        <Modal
          title={`Pilih yang ingin dibuat · ${
            creationType === 'folder' ? 'Folder' : 'Dokumen'
          }${selectedCategory ? ` · ${selectedCategory.name}` : ''}`}
          onClose={() => setDialog(null)}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                onClick={() => setDialog('choose-document-type')}
                className="text-sm font-medium text-brand-700 hover:underline"
              >
                Ganti jenis dokumen
              </button>
              <button
                type="button"
                onClick={() => setDialog('choose-document-category')}
                className="text-sm font-medium text-brand-700 hover:underline"
              >
                Ganti divisi
              </button>
            </div>
            {pickerTemplates.length ? (
              <div className="grid gap-3">
                {pickerTemplates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => template.isWord ? openWordTemplate(template, 'fill-word-template') : openNewDocument(template)}
                    className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-300 hover:bg-brand-50"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                      <FileText size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-slate-900">{template.name}</span>
                      <span className="mt-1 block text-sm text-slate-500">
                        {template.description || (template.isWord ? 'Template Word siap digunakan.' : 'Template Excel siap digunakan.')}
                      </span>
                      <span className="mt-2 block text-xs text-slate-400">
                        {template.isWord ? 'DOCX' : 'Versi ' + template.version}
                      </span>
                    </span>
                    <ArrowUpRight className="shrink-0 text-brand-700" size={16} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
                <FileText className="mx-auto text-slate-400" size={24} />
                <p className="mt-3 font-semibold text-slate-900">
                  Belum ada template untuk divisi ini
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Unggah template baru dan pilih divisi {selectedCategory?.name || 'ini'}.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setReturnToTemplatePicker(true)
                    setTemplateUploadError('')
                    setDialog('upload-template')
                  }}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                >
                  <Plus size={16} />
                  Unggah template
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {dialog === 'new-document' && (
        <Modal
          title={
            documentMode === 'edit'
              ? 'Edit dokumen'
              : documentMode === 'copy'
                ? 'Salin dokumen'
                : creationType === 'folder'
                  ? 'Buat folder dari template'
                  : 'Buat dokumen dari template'
          }
          onClose={() => setDialog(null)}
          wide
          fixedActions
        >
          <form
            onSubmit={generateDocument}
            onInvalidCapture={() => setDocumentSaveError('Periksa kolom yang ditandai sebelum menyimpan.')}
            className="workspace-fixed-form"
          >
            <div className="workspace-dialog-scroll space-y-4">
            {documentMode === 'create' ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="document-template-select"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Template Excel · Divisi {selectedCategory?.name || ''}
                  </label>
                  <button
                    type="button"
                    onClick={() => setDialog('choose-document-category')}
                    className="text-sm font-medium text-brand-700 hover:underline"
                  >
                    Ganti divisi
                  </button>
                </div>
                <div className="relative mt-1">
                  <select
                    id="document-template-select"
                    value={formTemplateId}
                    required
                    onChange={(event) => {
                      const template = categoryTemplates.find(
                        (item) => String(item.id) === event.target.value,
                      )
                      if (template) openNewDocument(template)
                    }}
                    className="w-full appearance-none rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-10"
                  >
                    {categoryTemplates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    aria-hidden="true"
                    size={16}
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500"
                  />
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                Template: <strong>{templateAnalysis?.template_name || 'Dokumen tersimpan'}</strong>
              </p>
            )}
            {documentMode !== 'create' && (
              <label className="block text-sm font-medium text-slate-700">
                Nama dokumen hasil
                <input
                  name="document_name"
                  value={documentName}
                  onChange={(event) => setDocumentName(event.target.value)}
                  placeholder="Contoh: Reimbursement November"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </label>
            )}
            {documentMode === 'edit' && editingFolderName && (
              <section className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                <div>
                  <h3 className="font-semibold text-slate-900">Foto folder</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Sudah ada {editingFolderPhotos.length} foto. Tambahkan beberapa foto sekaligus;
                    maksimal {MAX_FOLDER_PHOTOS} foto per folder.
                  </p>
                </div>
                {editingFolderPhotos.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {editingFolderPhotos.map((photo) => (
                      <img
                        key={photo.name}
                        src={apiAssetUrl(photo.url)}
                        alt={photo.name}
                        title={photo.name}
                        className="h-16 w-16 rounded-lg border border-slate-200 bg-white object-cover"
                      />
                    ))}
                  </div>
                )}
                <div className="space-y-2">
                  <p className="text-sm font-medium text-slate-700">
                    Foto baru dokumentasi / realisasi
                  </p>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700">
                    <Plus size={15} />
                    Tambah foto
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      multiple
                      onChange={appendEvidencePhotos}
                      className="sr-only"
                    />
                  </label>
                  {evidencePhotos.length ? (
                    <EvidencePhotoList photos={evidencePhotos} setPhotos={setEvidencePhotos} />
                  ) : (
                    <p className="text-xs text-slate-500">
                      Foto yang ditambahkan akan tercantum di sini.
                    </p>
                  )}
                  <p className="text-xs text-slate-500">
                    Maksimal {MAX_FOLDER_PHOTOS} foto per folder, 8 MB per foto dan total 30 MB.
                  </p>
                </div>
              </section>
            )}
            {documentMode === 'create' && (
              <section className="space-y-4 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    {creationType === 'folder' ? 'Folder dokumen' : 'Dokumen'}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    {creationType === 'folder'
                      ? 'Folder disimpan di DocuFill. Setelah dibuat, periksa isinya lalu kirim melalui email.'
                      : 'Dokumen akan dibuat tanpa folder. Setelah dibuat, periksa isinya lalu kirim melalui email.'}
                  </p>
                </div>
                {Object.entries({
                  purpose: ['Tujuan pengajuan', purpose, setPurpose],
                  applicantName: ['Nama pemohon', applicantName, setApplicantName],
                  applicationDate: ['Tanggal pengajuan', applicationDate, setApplicationDate],
                })
                  .filter(([kind]) => !submissionFields[kind])
                  .map(([kind, [label, value, setValue]]) => (
                    <label
                      key={kind}
                      className="block text-sm font-medium text-slate-700"
                    >
                      {label}
                      <input
                        type={kind === 'applicationDate' ? 'date' : 'text'}
                        required
                        value={value}
                        onChange={(event) => setValue(event.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </label>
                  ))}
                {creationType === 'folder' && (
                  <>
                    <label className="block text-sm font-medium text-slate-700">
                      Nama folder
                      <input
                        required
                        maxLength={120}
                        value={folderName}
                        onChange={(event) => setFolderName(event.target.value)}
                        placeholder="Contoh: Pengajuan Reyval November"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </label>
                    <section className="space-y-2">
                      <p className="text-sm font-medium text-slate-700">
                        Foto dokumentasi / realisasi (opsional)
                      </p>
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700">
                        <Plus size={15} />
                        Tambah foto
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                          multiple
                          onChange={appendEvidencePhotos}
                          className="sr-only"
                        />
                      </label>
                      {evidencePhotos.length > 0 ? (
                        <EvidencePhotoList photos={evidencePhotos} setPhotos={setEvidencePhotos} />
                      ) : (
                        <p className="text-xs text-slate-500">
                          Maksimal {MAX_FOLDER_PHOTOS} foto, 8 MB per foto dan total 30 MB. Foto tersimpan di DocuFill.
                        </p>
                      )}
                    </section>
                    <p className="rounded-lg bg-white px-3 py-2 text-sm text-slate-700">
                      Nama Excel:{' '}
                      <strong>
                        {buildSubmissionName({
                          purpose: getCurrentSubmissionValue('purpose'),
                          applicantName: getCurrentSubmissionValue('applicantName'),
                          applicationDate: getCurrentSubmissionValue('applicationDate'),
                        })}
                        .xlsx
                      </strong>
                    </p>
                  </>
                )}
              </section>
            )}
            {analysisError && <p role="alert" className="text-sm text-red-700">{analysisError}</p>}
            {!templateAnalysis && !analysisError && (
              <p className="text-sm text-slate-500">Sedang membaca struktur template Excel…</p>
            )}
            {templateAnalysis && (
              <>
                <p className="text-sm text-slate-600">
                  Sheet <strong>{templateAnalysis.sheet_name}</strong>. Isi informasi dasar dan
                  tambahkan baris item sesuai kebutuhan.
                </p>
                {templateAnalysis.diagnostics.map((diagnostic) => (
                  <p
                    key={diagnostic}
                    role="status"
                    className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
                  >
                    {diagnostic}
                  </p>
                ))}
                {templateAnalysis.fields.some(
                  (field) => !templateAnalysis.hidden_fields?.includes(field.key),
                ) && (
                  <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <h3 className="font-semibold text-slate-900">Informasi dokumen</h3>
                    <div className="grid gap-3">
                      {templateAnalysis.fields
                        .filter((field) => !templateAnalysis.hidden_fields?.includes(field.key))
                        .map((field) => {
                          const fieldOptions = getSpreadsheetFieldOptions(
                            field,
                            templateAnalysis,
                            formFields,
                          )
                          if (field.source === 'checkbox' || field.input_type === 'checkbox') {
                            const selectedOptions = Array.isArray(formFields[field.key])
                              ? formFields[field.key]
                              : []
                            return (
                              <fieldset
                                key={field.key}
                                className="space-y-2 rounded-lg border border-slate-200 bg-white p-3"
                              >
                                <legend className="px-1 text-sm font-medium text-slate-700">
                                  {field.label}
                                </legend>
                                {fieldOptions.map((option) => (
                                  <label
                                    key={option}
                                    className="flex items-center gap-2 text-sm font-normal text-slate-700"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={selectedOptions.includes(option)}
                                      onChange={(event) =>
                                        updateSpreadsheetFieldValue(
                                          field,
                                          event.target.checked
                                            ? [...selectedOptions, option]
                                            : selectedOptions.filter(
                                                (selectedOption) => selectedOption !== option,
                                              ),
                                        )
                                      }
                                      className="h-4 w-4 rounded border-slate-300 text-brand-700"
                                    />
                                    {option}
                                  </label>
                                ))}
                              </fieldset>
                            )
                          }
                          return (
                        <label key={field.key} className="block text-sm font-medium text-slate-700">
                          {field.label}
                          {fieldOptions.length || field.validation?.dependent ? (
                            <select
                              disabled={!fieldOptions.length}
                              required={
                                documentMode === 'create' &&
                                Boolean(getSubmissionFieldType(field.label))
                              }
                              value={formFields[field.key] || ''}
                              onChange={(event) =>
                                updateSpreadsheetFieldValue(field, event.target.value)
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                            >
                              <option value="">Pilih {field.label}</option>
                              {formFields[field.key] &&
                                !fieldOptions.includes(formFields[field.key]) && (
                                  <option value={formFields[field.key]}>
                                    {formFields[field.key]}
                                  </option>
                                )}
                              {fieldOptions.map((option) => (
                                <option key={option} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type={field.input_type || 'text'}
                              required={
                                documentMode === 'create' &&
                                Boolean(getSubmissionFieldType(field.label))
                              }
                              value={formFields[field.key] || ''}
                              onChange={(event) =>
                                updateSpreadsheetFieldValue(field, event.target.value)
                              }
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                            />
                          )}
                        </label>
                          )
                        })}
                    </div>
                  </section>
                )}
                {customFields.length > 0 && (
                  <section className="space-y-3 rounded-xl border border-slate-200 p-4">
                    <div>
                      <h3 className="font-semibold text-slate-900">Informasi tambahan</h3>
                      <p className="text-xs text-slate-500">
                        Isian ini sudah diatur di template. Ubah daftar atau selnya dari halaman
                        Templates.
                      </p>
                    </div>
                    <div className="grid gap-3">
                      {customFields.map((field, index) =>
                        field.input_type === 'checkbox' ? (
                          <fieldset
                            key={field.key}
                            className="space-y-2 rounded-lg border border-slate-200 bg-white p-3"
                          >
                            <legend className="px-1 text-sm font-medium text-slate-700">
                              {field.label}
                            </legend>
                            {(field.options || []).map((option) => {
                              const selectedOptions = Array.isArray(field.value)
                                ? field.value
                                : []
                              return (
                                <label
                                  key={option}
                                  className="flex items-center gap-2 text-sm font-normal text-slate-700"
                                >
                                  <input
                                    type="checkbox"
                                    checked={selectedOptions.includes(option)}
                                    onChange={(event) =>
                                      setCustomFields((current) =>
                                        current.map((item, itemIndex) =>
                                          itemIndex === index
                                            ? {
                                                ...item,
                                                value: event.target.checked
                                                  ? [...selectedOptions, option]
                                                  : selectedOptions.filter(
                                                      (selectedOption) =>
                                                        selectedOption !== option,
                                                    ),
                                              }
                                            : item,
                                        ),
                                      )
                                    }
                                    className="h-4 w-4 rounded border-slate-300 text-brand-700"
                                  />
                                  {option}
                                </label>
                              )
                            })}
                          </fieldset>
                        ) : (
                          <label
                            key={field.key}
                            className="block text-sm font-medium text-slate-700"
                          >
                            {field.label}
                            {field.input_type === 'select' && field.options?.length ? (
                              <select
                                required={
                                  documentMode === 'create' &&
                                  Boolean(getSubmissionFieldType(field.label))
                                }
                                value={field.value || ''}
                                onChange={(event) =>
                                  setCustomFields((current) =>
                                    current.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? { ...item, value: event.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                              >
                                <option value="">Pilih {field.label}</option>
                                {field.value && !field.options.includes(field.value) && (
                                  <option value={field.value}>{field.value}</option>
                                )}
                                {field.options.map((option) => (
                                  <option key={option} value={option}>
                                    {option}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={field.input_type || 'text'}
                                step={field.input_type === 'number' ? 'any' : undefined}
                                required={
                                  documentMode === 'create' &&
                                  Boolean(getSubmissionFieldType(field.label))
                                }
                                value={field.value || ''}
                                onChange={(event) =>
                                  setCustomFields((current) =>
                                    current.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? { ...item, value: event.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                              />
                            )}
                          </label>
                        ),
                      )}
                    </div>
                  </section>
                )}
                <section className="space-y-3">
                  <h3 className="font-semibold text-slate-900">Rincian item</h3>
                  {templateAnalysis.max_items != null && (
                    <p className="text-xs text-slate-500">
                      Maksimal {templateAnalysis.max_items} baris sesuai ruang pada template.
                    </p>
                  )}
                  {templateAnalysis.headers.some((header) => header.input_type === 'sequence') && (
                    <p className="text-xs text-slate-500">
                      Nomor rincian akan diisi otomatis.
                    </p>
                  )}
                  {templateAnalysis.headers.some(
                    (header) => !header.editable && header.input_type !== 'sequence',
                  ) && (
                    <p className="text-xs text-slate-500">
                      Kolom dengan rumus pada template akan dihitung otomatis.
                    </p>
                  )}
                  {itemRows.map((item, rowIndex) => (
                    <div key={rowIndex} className="space-y-2">
                      <div role="group" aria-label={`Item ${rowIndex + 1}`} data-added-key={`excel-row-${rowIndex}`} tabIndex={-1} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-medium text-slate-700">Item {rowIndex + 1}</p>
                          {itemRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setItemRows((current) =>
                                  current.filter((_, index) => index !== rowIndex),
                                )
                              }
                              className="text-xs font-medium text-red-700"
                            >
                              Hapus item
                            </button>
                          )}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                          {templateAnalysis.headers
                            .filter((header) => header.editable)
                            .map((header) => (
                              <label
                                key={header.key}
                                className="block text-sm font-medium text-slate-700"
                              >
                                {header.label}
                                {header.options?.length ? (
                                  <select
                                    value={item[header.key] || ''}
                                    onChange={(event) =>
                                      updateItemValue(rowIndex, header.key, event.target.value)
                                    }
                                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                                  >
                                    <option value="">Pilih {header.label}</option>
                                    {item[header.key] &&
                                      !header.options.includes(item[header.key]) && (
                                        <option value={item[header.key]}>{item[header.key]}</option>
                                      )}
                                    {header.options.map((option) => (
                                      <option key={option} value={option}>
                                        {option}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    type={header.input_type || 'text'}
                                    step={header.input_type === 'number' ? 'any' : undefined}
                                    value={item[header.key] || ''}
                                    onChange={(event) =>
                                      updateItemValue(rowIndex, header.key, event.target.value)
                                    }
                                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                                  />
                                )}
                              </label>
                            ))}
                        </div>
                      </div>
                      {rowIndex === itemRows.length - 1 && (
                        <button
                          type="button"
                          disabled={
                            templateAnalysis.max_items != null &&
                            itemRows.length >= templateAnalysis.max_items
                          }
                          onClick={(event) => {
                            revealAdded(event, `excel-row-${itemRows.length}`)
                            setItemRows((current) => [...current, {}])
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Plus size={15} />
                          Tambah item
                        </button>
                      )}
                    </div>
                  ))}
                </section>
              </>
            )}
            </div>
            <ModalActions
              onCancel={() => setDialog(null)}
              saving={saving}
              formNoValidate={Boolean(savePhotosOnly)}
              error={documentSaveError}
              submitLabel={
                documentMode === 'edit' ? 'Simpan perubahan' : documentMode === 'copy' ? 'Buat salinan' : 'Buat dokumen'
              }
            />
          </form>
        </Modal>
      )}

      {dialog === 'folder-workflow' && folderPreview && (
        <Modal
          title={
            folderWorkflowStep === 'review'
              ? folderPreview.folder_name
                ? 'Periksa isi folder'
                : 'Periksa isi dokumen'
              : folderPreview.folder_name
                ? 'Kirim folder lewat email'
                : 'Kirim dokumen lewat email'
          }
          onClose={() => setDialog(null)}
          wide
        >
          {folderWorkflowStep === 'review' ? (
            <div className="space-y-5">
              <div className="rounded-xl bg-brand-50 p-4">
                <p className="text-sm text-slate-600">
                  {folderPreview.folder_name ? 'Folder' : 'Dokumen'}
                </p>
                <h3 className="text-lg font-semibold text-slate-900">
                  {folderPreview.folder_name || folderPreview.document_name}
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Dokumen: {folderPreview.document_name} · Template: {folderPreview.template_name} · Sheet: {folderPreview.sheet_name}
                </p>
              </div>

              <section className="space-y-3">
                <h3 className="font-semibold text-slate-900">Isi Excel</h3>
                {folderPreview.fields.length > 0 && (
                  <div className="grid gap-3">
                    {folderPreview.fields.map((field) => (
                      <div key={field.key} className="rounded-lg border border-slate-200 p-3">
                        <p className="text-xs text-slate-500">{field.label}</p>
                        <p className="mt-1 break-words text-sm text-slate-800">
                          {Array.isArray(field.value)
                            ? field.value.join(', ') || '—'
                            : field.value || '—'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
                {folderPreview.custom_fields.length > 0 && (
                  <div className="grid gap-3">
                    {folderPreview.custom_fields.map((field) => (
                      <div key={field.key} className="rounded-lg border border-slate-200 p-3">
                        <p className="text-xs text-slate-500">{field.label}</p>
                        <p className="mt-1 break-words text-sm text-slate-800">{field.value || '—'}</p>
                      </div>
                    ))}
                  </div>
                )}
                {folderPreview.headers.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="min-w-full text-left text-sm">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          {folderPreview.headers.map((header) => (
                            <th key={header.key} className="px-3 py-2 font-medium">
                              {header.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {folderPreview.items.map((row, rowIndex) => (
                          <tr key={rowIndex} className="border-t border-slate-100">
                            {folderPreview.headers.map((header) => (
                              <td key={header.key} className="px-3 py-2 text-slate-700">
                                {row[header.key] || '—'}
                              </td>
                            ))}
                          </tr>
                        ))}
                        {!folderPreview.items.length && (
                          <tr>
                            <td
                              colSpan={folderPreview.headers.length}
                              className="px-3 py-4 text-center text-slate-500"
                            >
                              Tidak ada rincian item.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {folderPreview.folder_name && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-slate-900">Foto dokumentasi / realisasi</h3>
                    <span className="text-xs text-slate-500">{folderPreview.photos.length} foto</span>
                  </div>
                  {folderPreview.photos.length ? (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {folderPreview.photos.map((photo) => (
                        <figure key={photo.name} className="overflow-hidden rounded-xl border border-slate-200">
                          <a href={apiAssetUrl(photo.url)} target="_blank" rel="noreferrer">
                            <img
                              src={apiAssetUrl(photo.url)}
                              alt={photo.name}
                              className="h-48 w-full bg-slate-100 object-contain"
                            />
                          </a>
                          <figcaption className="truncate px-3 py-2 text-xs text-slate-600">
                            {photo.name}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">
                      Tidak ada foto di folder ini.
                    </p>
                  )}
                </section>
              )}

              {folderWorkflowError && (
                <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
                  {folderWorkflowError}
                </p>
              )}
              <div className="workspace-modal-actions flex flex-wrap justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setDialog('new-document')}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
                >
                  Kembali isi data
                </button>
                <button
                  type="button"
                  onClick={continueToEmail}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
                >
                  Lanjut ke email
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={openFolderEmailDraft} className="space-y-4">
              <p className="rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
                Klik <strong>Unduh dan buka Gmail</strong> untuk mengunduh
                {folderPreview.folder_name ? ' ZIP berisi Excel dan foto' : ' file Excel'}
                {' '}dan membuka draft. Seret file dari folder <strong>Downloads</strong> ke area
                tulis email, atau pilih file lewat ikon penjepit kertas di Gmail.
              </p>
              {downloadedPreviewId === folderPreview.id && (
                <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
                  Cek daftar unduhan browser untuk mengambil file lampiran.
                  {gmailDraftUrl && (
                    <>
                      {' '}Jika tab Gmail belum terbuka,{' '}
                      <a href={gmailDraftUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                        buka draft Gmail
                      </a>.
                    </>
                  )}
                </p>
              )}
              {folderWorkflowError && (
                <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
                  {folderWorkflowError}
                </p>
              )}
              {matchedEmailTemplate ? (
                <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-900">
                  Template email otomatis: <strong>{matchedEmailTemplate.name}</strong>
                </p>
              ) : (
                <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  No data template email untuk dokumen{' '}
                  <strong>{folderPreview.template_name}</strong>. Isi email secara manual atau
                  tambahkan template email untuk template dokumen ini.
                </p>
              )}

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-slate-700">Kirim kepada</legend>
                {emailRecipients.length ? (
                  <div className="grid gap-2 rounded-lg border border-slate-200 p-3">
                    {emailRecipients.map((recipient) => (
                      <label key={recipient.id} className="flex items-center gap-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          checked={selectedEmailRecipients.includes(recipient.email)}
                          onChange={(event) =>
                            setSelectedEmailRecipients((current) =>
                              event.target.checked
                                ? [...current, recipient.email]
                                : current.filter((email) => email !== recipient.email),
                            )
                          }
                        />
                        <span className="break-all">{recipient.email}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    Belum ada alamat email tersimpan.{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setDialog(null)
                        setActiveSection('email-templates')
                      }}
                      className="font-semibold underline"
                    >
                      Kelola alamat email
                    </button>
                  </p>
                )}
              </fieldset>

              <label className="block text-sm font-medium text-slate-700">
                Subjek
                <span className="mt-1 block text-xs font-normal text-slate-500">
                  Gunakan {'{document_name}'} agar otomatis berisi tujuan, nama, dan tanggal pengajuan.
                </span>
                <input
                  required
                  maxLength={255}
                  value={emailSubject}
                  onChange={(event) => setEmailSubject(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                Isi email
                <textarea
                  required
                  maxLength={15000}
                  rows={7}
                  value={emailBody}
                  onChange={(event) => setEmailBody(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  placeholder="Tulis pesan email di sini…"
                />
              </label>
              <div className="flex flex-wrap justify-between gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setFolderWorkflowStep('review')}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
                >
                  Kembali periksa {folderPreview.folder_name ? 'folder' : 'dokumen'}
                </button>
                <div className="flex flex-wrap justify-end gap-3">
                  <button
                    type="button"
                    onClick={downloadFolderPreviewFile}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
                  >
                    <Download size={15} />
                    Unduh saja
                  </button>
                  <button
                    type="submit"
                    disabled={
                      !selectedEmailRecipients.length ||
                      !emailSubject.trim() ||
                      !emailBody.trim()
                    }
                    className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    <Send size={15} />
                    Unduh dan buka Gmail
                  </button>
                </div>
              </div>
            </form>
          )}
        </Modal>
      )}

      {dialog === 'email-template' && (
        <Modal
          title={editingEmailTemplateId ? 'Edit template email' : 'Template email baru'}
          onClose={() => setDialog(null)}
        >
          <form onSubmit={saveEmailTemplate} className="space-y-4">
            <label className="block text-sm font-medium text-slate-700">
              Nama template
              <input
                required
                maxLength={120}
                value={emailTemplateForm.name}
                onChange={(event) =>
                  setEmailTemplateForm((current) => ({ ...current, name: event.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Template dokumen terkait
              <select
                required
                value={emailTemplateForm.document_template_id}
                onChange={(event) =>
                  setEmailTemplateForm((current) => ({
                    ...current,
                    document_template_id: event.target.value,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="">Pilih template dokumen</option>
                {spreadsheetTemplates.map((template) => {
                  const linkedElsewhere = emailTemplates.some(
                    (emailTemplate) =>
                      String(emailTemplate.id) !== String(editingEmailTemplateId) &&
                      String(emailTemplate.document_template_id) === String(template.id),
                  )
                  return (
                    <option
                      key={template.id}
                      value={template.id}
                      disabled={linkedElsewhere}
                    >
                      {template.category_name || 'Tanpa divisi'} · {template.name}
                      {linkedElsewhere ? ' (sudah dipakai)' : ''}
                    </option>
                  )
                })}
              </select>
              {!spreadsheetTemplates.length && (
                <span className="mt-1 block text-xs font-normal text-amber-800">
                  Belum ada template Excel yang dapat dipasangkan.
                </span>
              )}
            </label>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-slate-700">Penerima default</legend>
              {emailRecipients.length ? (
                <div className="grid gap-2 rounded-lg border border-slate-200 p-3">
                  {emailRecipients.map((recipient) => (
                    <label key={recipient.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={emailTemplateForm.recipients.includes(recipient.email)}
                        onChange={(event) =>
                          setEmailTemplateForm((current) => ({
                            ...current,
                            recipients: event.target.checked
                              ? [...current.recipients, recipient.email]
                              : current.recipients.filter((email) => email !== recipient.email),
                          }))
                        }
                      />
                      <span className="break-all">{recipient.email}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-amber-800">
                  Tambahkan alamat email dari tab Templates Email terlebih dahulu.
                </p>
              )}
            </fieldset>
            <label className="block text-sm font-medium text-slate-700">
              Subjek
              <span className="mt-1 block text-xs font-normal text-slate-500">
                Token {'{document_name}'} akan diganti otomatis, misalnya Pengajuan Reimbursement - Reyval Danendra 06112026.
              </span>
              <input
                required
                maxLength={255}
                value={emailTemplateForm.subject}
                onChange={(event) =>
                  setEmailTemplateForm((current) => ({ ...current, subject: event.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Isi email
              <textarea
                required
                maxLength={15000}
                rows={7}
                value={emailTemplateForm.body}
                onChange={(event) =>
                  setEmailTemplateForm((current) => ({ ...current, body: event.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <ModalActions
              onCancel={() => setDialog(null)}
              saving={saving}
              disabled={!emailTemplateForm.recipients.length}
              submitLabel="Simpan template email"
            />
          </form>
        </Modal>
      )}

      {dialog === 'upload-template' && (
        <Modal
          title="Tambah template"
          onClose={() => {
            setReturnToTemplatePicker(false)
            setDialog(null)
          }}
        >
          <form onSubmit={uploadTemplate} className="space-y-5">
            {templateUploadError && (
              <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{templateUploadError}</p>
            )}
            <p className="text-sm text-slate-600">Pilih divisi dan file. Setelah mengunggah, Anda bisa meninjau kolom isian template.</p>
            <section className="space-y-4 rounded-xl border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-900">Informasi template</h3>
              <FormField name="name" label="Nama template" required />
              <label className="block text-sm font-medium text-slate-700">
                Divisi
                <select
                  name="category_id"
                  required
                  defaultValue={selectedCategoryId || categories[0]?.id || ''}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
              <FormField name="description" label="Deskripsi (opsional)" />
            </section>
            <section className="workspace-file-picker"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault()
                if (event.dataTransfer.files.length !== 1) {
                  setTemplateUploadError('Tarik satu file template saja.')
                  return
                }
                event.currentTarget.querySelector('input[type=file]').files = event.dataTransfer.files
                setTemplateUploadError('')
              }}>
              <label className="block text-sm font-semibold text-slate-800">
                <span className="mb-2 flex items-center gap-2"><UploadCloud size={20} aria-hidden="true" /> File template</span>
                <input
                  name="file"
                  type="file"
                  accept=".xlsx,.docx"
                  onChange={() => setTemplateUploadError('')}
                  required
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal"
                />
              </label>
              <p className="text-xs text-slate-500">
                Pilih atau seret satu file Word (.docx) atau Excel (.xlsx) ke area ini.
              </p>
            </section>
            <ModalActions
              onCancel={() => setDialog(null)}
              saving={saving}
              submitLabel="Unggah dan lanjutkan"
            />
          </form>
        </Modal>
      )}
      {dialog === 'edit-template-fields' && (
        <Modal
          title="Pengaturan form template"
          onClose={() => {
            if (returnToTemplatePicker) {
              setDialog('choose-document-template')
              setReturnToTemplatePicker(false)
            } else {
              setDialog(null)
            }
          }}
          wide
          fixedActions
        >
          <form onSubmit={saveTemplateFields} className="workspace-fixed-form">
            <div className="workspace-dialog-scroll space-y-4">
            {templateAnalysisError && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {templateAnalysisError}
              </p>
            )}
            {!templateFieldAnalysis && !templateAnalysisError && (
              <p className="text-sm text-slate-500">Sedang membaca struktur template Excel…</p>
            )}
            {templateFieldAnalysis && (
              <>
                {templateFieldAnalysis.diagnostics?.map((message) => (
                  <p key={message} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    {message}
                  </p>
                ))}
                <p className="text-sm text-slate-600">
                  Cocokkan pratinjau form dengan sheet{' '}
                  <strong>{templateFieldAnalysis.sheet_name}</strong>. Kalau ada bagian yang
                  belum terwakili, tambahkan field di pengaturan template di bawah. Dokumen yang
                  dibuat nanti akan memakai susunan ini.
                </p>
                <section className="rounded-xl border border-slate-200 p-4">
                  <h3 className="font-semibold text-slate-900">Peta sheet workbook</h3>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {(templateFieldAnalysis.workbook?.sheets || []).map((sheet) => {
                      const sheetAnalyses = (templateFieldAnalysis.sheets || []).filter(
                        (candidate) => candidate.sheet_name === sheet.name,
                      )
                      const structure =
                        templateFieldAnalysis.workbook?.sheet_structures?.[sheet.name] || {}
                      const packageObjects =
                        templateFieldAnalysis.workbook?.package_objects?.sheets?.[sheet.name] ||
                        {}
                      return (
                        <div
                          key={sheet.name}
                          className="rounded-lg bg-slate-50 p-3 text-sm"
                        >
                          <strong>{sheet.name}</strong>
                          <span className="ml-2 text-xs text-slate-500">
                            {sheet.state === 'hidden' ? 'Tersembunyi' : 'Terlihat'}
                          </span>
                          <p className="text-xs text-slate-600">
                            {sheetAnalyses.reduce(
                              (total, candidate) => total + candidate.fields.length,
                              0,
                            )}{' '}
                            field ·{' '}
                            {sheetAnalyses.reduce(
                              (total, candidate) => total + candidate.headers.length,
                              0,
                            )}{' '}
                            kolom tabel · {structure.data_validations?.length || 0} validasi ·{' '}
                            {structure.merged_ranges?.length || 0} merged ·{' '}
                            {structure.formulas?.length || 0} rumus ·{' '}
                            {structure.images?.length || 0} gambar ·{' '}
                            {packageObjects.drawing_textboxes?.length || 0} kotak teks
                          </p>
                        </div>
                      )
                    })}
                  </div>
                </section>
                {templateFieldAnalysis.unmapped_elements?.length > 0 && (
                  <section className="rounded-xl border border-amber-300 bg-amber-50 p-4">
                    <h3 className="font-semibold text-amber-900">
                      Elemen belum dipetakan
                    </h3>
                    <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-amber-900">
                      {templateFieldAnalysis.unmapped_elements.map((element, index) => (
                        <li key={`${element.kind}-${element.cell || index}`}>
                          {element.message}
                          {element.cell ? ` (${element.cell})` : ''}
                          {element.ranges?.length ? `: ${element.ranges.join(', ')}` : ''}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <section className="space-y-4 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
                  <div>
                    <h3 className="font-semibold text-slate-900">Pratinjau form dokumen</h3>
                    <p className="text-xs text-slate-600">
                      Periksa apakah informasi dan rincian ini sudah cocok dengan isi Excel.
                      Pratinjau hanya contoh, tidak menyimpan data.
                    </p>
                  </div>
                  {(templateFieldAnalysis.fields.length > 0 ||
                    templateCustomFields.length > 0) && (
                    <div className="grid gap-3">
                      {templateFieldAnalysis.fields
                        .filter((field) => !templateHiddenFields.includes(field.key))
                        .map((field) => (
                          <div key={field.key}>
                            <div className="flex items-center justify-between gap-2">
                              <input
                                value={field.label}
                                onChange={(event) =>
                                  updateReviewedField(
                                    'fields',
                                    field.key,
                                    'label',
                                    event.target.value,
                                  )
                                }
                                aria-label={`Nama field ${field.label}`}
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium"
                              />
                              {field.source === 'checkbox' ||
                              field.source === 'form_control' ? (
                                <span className="rounded-lg bg-slate-100 px-2 py-2 text-xs text-slate-600">
                                  Kotak centang
                                </span>
                              ) : (
                                <select
                                  value={field.input_type || 'text'}
                                  onChange={(event) =>
                                    updateReviewedField(
                                      'fields',
                                      field.key,
                                      'input_type',
                                      event.target.value,
                                    )
                                  }
                                  aria-label={`Jenis field ${field.label}`}
                                  className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm"
                                >
                                  <option value="text">Teks</option>
                                  <option value="date">Tanggal</option>
                                  <option value="number">Angka</option>
                                  <option value="select">Dropdown</option>
                                  <option value="checkbox">Kotak centang</option>
                                </select>
                              )}
                              <button
                                type="button"
                                onClick={() => removeTemplateField(field.key)}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                              >
                                <Trash2 size={14} />
                                Hapus dari form
                              </button>
                            </div>
                            <label className="block text-sm font-medium text-slate-700">
                              {field.source === 'checkbox' ||
                              field.input_type === 'checkbox' ? (
                                <div className="mt-1 flex flex-wrap gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                                  {(templateFieldOptions[field.key] ?? field.options ?? []).map(
                                    (option) => (
                                      <span
                                        key={option}
                                        className="inline-flex items-center gap-2 text-sm text-slate-600"
                                      >
                                        <input type="checkbox" disabled />
                                        {option}
                                      </span>
                                    ),
                                  )}
                                </div>
                              ) : (templateFieldOptions[field.key] ?? field.options)?.length ? (
                                <select
                                  disabled
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-100"
                                >
                                  <option>
                                    {(templateFieldOptions[field.key] ?? field.options)[0]}
                                  </option>
                                </select>
                              ) : (
                                <input
                                  type={field.input_type || 'text'}
                                  disabled
                                  placeholder={`Contoh isian (${field.input_cell})`}
                                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-100"
                                />
                              )}
                              <span className="mt-1 block text-xs font-normal text-slate-500">
                                Sel {field.input_cell} · {field.confidence >= 0.85 ? 'Cocok dengan pola template' : 'Periksa alamat isian'}
                              </span>
                            </label>
                            {field.source !== 'form_control' && (
                              <FieldOptionsEditor
                                label={field.label}
                                inputType={field.input_type}
                                options={templateFieldOptions[field.key] ?? field.options}
                                templates={spreadsheetTemplates}
                                currentTemplateId={editingTemplateId}
                                currentTemplateOptions={templateFieldOptions}
                                onChange={(options) =>
                                  setTemplateFieldOptions((current) => ({
                                    ...current,
                                    [field.key]: options,
                                  }))
                                }
                              />
                            )}
                          </div>
                        ))}
                      {templateCustomFields.map((field) => (
                        <label
                          key={field.key}
                          className="block text-sm font-medium text-slate-700"
                        >
                          {field.label || 'Field tambahan'}
                          {field.input_type === 'checkbox' ? (
                            <span className="mt-1 flex flex-wrap gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                              {(
                                templateFieldOptions[field.key] ??
                                field.options ??
                                []
                              ).map((option) => (
                                <span
                                  key={option}
                                  className="inline-flex items-center gap-2 text-sm text-slate-600"
                                >
                                  <input type="checkbox" disabled />
                                  {option}
                                </span>
                              ))}
                            </span>
                          ) : field.input_type === 'select' &&
                            (templateFieldOptions[field.key] ?? field.options)?.length ? (
                            <select
                              disabled
                              className="mt-1 w-full rounded-lg border border-brand-300 bg-white px-3 py-2 disabled:opacity-100"
                            >
                              <option>
                                {(templateFieldOptions[field.key] ?? field.options)[0]}
                              </option>
                            </select>
                          ) : (
                            <input
                              type={field.input_type || 'text'}
                              disabled
                              placeholder={
                                field.cell
                                  ? `Contoh isian (${field.cell})`
                                  : 'Tentukan sel Excel di pengaturan'
                              }
                              className="mt-1 w-full rounded-lg border border-brand-300 bg-white px-3 py-2 disabled:opacity-100"
                            />
                          )}
                          <span className="mt-1 block text-xs font-normal text-slate-500">
                            Field tambahan{field.cell ? ` untuk sel ${field.cell}` : ''}
                          </span>
                        </label>
                      ))}
                      {templateHiddenFields.length > 0 && (
                        <div className="space-y-2 border-t border-slate-200 pt-3">
                          <h4 className="text-sm font-semibold text-slate-800">
                            Field dihapus dari form
                          </h4>
                          {templateFieldAnalysis.fields
                            .filter((field) => templateHiddenFields.includes(field.key))
                            .map((field) => (
                              <div
                                key={field.key}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="text-sm text-slate-600">{field.label}</span>
                                <button
                                  type="button"
                                  onClick={() => restoreTemplateField(field.key)}
                                  className="rounded px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50"
                                >
                                  Pulihkan
                                </button>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                  )}
                  {templateFieldAnalysis.headers.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-sm font-semibold text-slate-800">Rincian item</h4>
                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        {templateFieldAnalysis.headers.map((header) => (
                          <div
                            key={header.key}
                            className="block space-y-2 text-sm font-medium text-slate-700"
                          >
                            <input
                              value={header.label}
                              onChange={(event) =>
                                updateReviewedField(
                                  'headers',
                                  header.key,
                                  'label',
                                  event.target.value,
                                )
                              }
                              aria-label={`Nama kolom ${header.label}`}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2"
                            />
                            {header.editable && (
                              <select
                                value={header.input_type || 'text'}
                                onChange={(event) =>
                                  updateReviewedField(
                                    'headers',
                                    header.key,
                                    'input_type',
                                    event.target.value,
                                  )
                                }
                                aria-label={`Jenis kolom ${header.label}`}
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                              >
                                <option value="text">Teks</option>
                                <option value="date">Tanggal</option>
                                <option value="number">Angka</option>
                                <option value="select">Dropdown</option>
                              </select>
                            )}
                            {header.editable &&
                            (templateFieldOptions[header.key] ?? header.options)?.length ? (
                              <select
                                disabled
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-100"
                              >
                                <option>
                                  {(templateFieldOptions[header.key] ?? header.options)[0] ||
                                    `Contoh (${header.cell})`}
                                </option>
                              </select>
                            ) : (
                              <input
                                type={header.editable ? header.input_type || 'text' : 'text'}
                                disabled
                                placeholder={
                                  header.input_type === 'sequence'
                                    ? 'Nomor otomatis'
                                    : header.editable
                                      ? `Contoh isian (${header.cell})`
                                      : 'Otomatis dari template'
                                }
                                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-100"
                              />
                            )}
                            <span className="mt-1 block text-xs font-normal text-slate-500">
                              Kolom Excel {header.cell}
                              {!header.editable && header.input_type !== 'sequence'
                                ? ' · otomatis'
                                : ''}
                            </span>
                            {header.editable && (
                              <FieldOptionsEditor
                                label={header.label}
                                inputType={header.input_type}
                                options={templateFieldOptions[header.key] ?? header.options}
                                templates={spreadsheetTemplates}
                                currentTemplateId={editingTemplateId}
                                currentTemplateOptions={templateFieldOptions}
                                onChange={(options) =>
                                  setTemplateFieldOptions((current) => ({
                                    ...current,
                                    [header.key]: options,
                                  }))
                                }
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {templateFieldAnalysis.fields.length === 0 &&
                    templateCustomFields.length === 0 &&
                    templateFieldAnalysis.headers.length === 0 && (
                      <p className="text-sm text-amber-800">
                        Belum ada field yang terdeteksi. Periksa format sheet Excel.
                      </p>
                    )}
                </section>
                <div>
                  <h3 className="font-semibold text-slate-900">Field tambahan template</h3>
                  <p className="text-xs text-slate-500">
                    Tambahkan isian baru dengan judul, sel Excel tujuan, serta pilihan dropdown
                    atau kotak pilihan buatan Anda sendiri.
                  </p>
                </div>
                {templateCustomFields.map((field, index) => (
                  <div
                    key={field.key}
                    data-added-key={field.key}
                    className="grid gap-3 rounded-lg bg-slate-50 p-3"
                  >
                    <label className="text-sm font-medium text-slate-700">
                      Judul isian
                      <input
                        required
                        value={field.label}
                        onChange={(event) =>
                          setTemplateCustomFields((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index ? { ...item, label: event.target.value } : item,
                            ),
                          )
                        }
                        placeholder="Contoh: Tanggal pengajuan"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      Sel Excel
                      <input
                        required
                        value={field.cell}
                        onChange={(event) =>
                          setTemplateCustomFields((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, cell: event.target.value.toUpperCase() }
                                : item,
                            ),
                          )
                        }
                        placeholder="Contoh: E6"
                        maxLength={8}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </label>
                    {['select', 'checkbox'].includes(field.input_type) && (
                      <FieldOptionsEditor
                        label={field.label}
                        inputType={field.input_type}
                        options={templateFieldOptions[field.key]}
                        templates={spreadsheetTemplates}
                        currentTemplateId={editingTemplateId}
                        currentTemplateOptions={templateFieldOptions}
                        onChange={(options) =>
                          setTemplateFieldOptions((current) => ({
                            ...current,
                            [field.key]: options,
                          }))
                        }
                      />
                    )}
                    <label className="text-sm font-medium text-slate-700">
                      Jenis
                      <select
                        value={field.input_type || 'text'}
                        onChange={(event) => {
                          setTemplateCustomFields((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, input_type: event.target.value }
                                : item,
                            ),
                          )
                          if (!['select', 'checkbox'].includes(event.target.value)) {
                            setTemplateFieldOptions((current) => {
                              const next = { ...current }
                              delete next[field.key]
                              return next
                            })
                          }
                        }}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                      >
                        <option value="text">Teks</option>
                        <option value="date">Tanggal</option>
                        <option value="number">Angka</option>
                        <option value="select">Dropdown</option>
                        <option value="checkbox">Kotak centang</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setTemplateCustomFields((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                        setTemplateFieldOptions((current) => {
                          const next = { ...current }
                          delete next[field.key]
                          return next
                        })
                      }}
                      aria-label={`Hapus ${field.label || 'isian tambahan'}`}
                      className="self-end rounded-lg px-3 py-2 text-red-700 hover:bg-red-50"
                    >
                      <Trash2 size={16} />
                      Hapus isian
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={templateCustomFields.length >= 40}
                  onClick={(event) => {
                    const key = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
                    revealAdded(event, key)
                    setTemplateCustomFields((current) => [...current, { key, label: '', cell: '', input_type: 'text' }])
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 disabled:opacity-50"
                >
                  <Plus size={15} aria-hidden="true" />
                  Tambah isian
                </button>
              </>
            )}
            </div>
            <ModalActions
              onCancel={() => {
                if (returnToTemplatePicker) {
                  setDialog('choose-document-template')
                  setReturnToTemplatePicker(false)
                } else {
                  setDialog(null)
                }
              }}
              saving={saving}
              submitLabel="Simpan form template"
              disabled={!templateFieldAnalysis}
            />
          </form>
        </Modal>
      )}
      {dialog === 'wallpaper' && (
        <Modal title="Ubah wallpaper" onClose={() => setDialog(null)}>
          <div className="space-y-5">
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-800">Pilihan wallpaper</h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {wallpaperPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => saveWallpaper({ type: 'preset', value: preset.id })}
                    aria-pressed={wallpaper.type === 'preset' && wallpaper.value === preset.id}
                    className={`overflow-hidden rounded-xl border-2 text-left transition ${
                      wallpaper.type === 'preset' && wallpaper.value === preset.id
                        ? 'border-brand-600 ring-2 ring-brand-100'
                        : 'border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    <span
                      className="block h-20"
                      style={{ background: preset.background }}
                    />
                    <span className="block px-3 py-2 text-sm font-medium text-slate-700">
                      {preset.label}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <section className="space-y-2 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-800">Gambar sendiri</h3>
              <p className="text-xs text-slate-500">
                Pilih JPG, PNG, atau WebP hingga 12 MB. Gambar diproses di browser dan disimpan hanya di browser ini.
              </p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={wallpaperBusy}
                onChange={uploadWallpaper}
                className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-60"
              />
              {wallpaperBusy && (
                <p role="status" className="text-sm text-slate-500">
                  Memproses wallpaper…
                </p>
              )}
            </section>
            {wallpaper.type === 'image' && (
              <button
                type="button"
                onClick={() => saveWallpaper({ type: 'preset', value: 'plain' })}
                className="text-sm font-medium text-red-700"
              >
                Hapus gambar dan kembali ke wallpaper polos
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}

export default App
